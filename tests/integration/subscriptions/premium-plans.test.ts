import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addPeriod } from '../../../src/modules/subscriptions/index.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import {
  bearer,
  refreshSession,
  signInAdmin,
  signUpVerified,
  verifyPhone,
  type SignedInUser,
} from '../../helpers/identity.js';
import { NEAR } from '../../helpers/marketplace.js';
import { payByCheckout } from '../../helpers/payments.js';
import { buyPlan, checkout, planOverview, verifiedBusiness } from '../../helpers/subscriptions.js';

const DAY_SECONDS = 24 * 60 * 60;

describe('premium plans', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
  });
  afterAll(() => h.close());

  const search = async (q: string) =>
    (
      await h.http
        .get('/api/v1/discovery/search')
        .query({ q, lat: NEAR[0]!.latitude, lng: NEAR[0]!.longitude })
        .expect(200)
    ).body.data.results as { name: string; plan: string; featured: boolean }[];
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body.data as {
      type: string;
    }[];
  // Moves the clock on a week at a time, running the timer and refreshing sessions as the apps would, so
  // no refresh token runs out on the way.
  const later = async (days: number, ...users: SignedInUser[]) => {
    for (let left = days; left > 0; left -= 7) {
      h.clock.advance(Math.min(left, 7) * DAY_SECONDS);
      await h.container.sweep();
      for (const user of [admin, ...users]) await refreshSession(h, user);
    }
  };

  it('shows the price list to anyone, with yearly plans 15% off', async () => {
    const plans = (await h.http.get('/api/v1/subscriptions/plans').expect(200)).body.data;
    expect(plans.map((plan: { code: string }) => plan.code)).toEqual(['free', 'premium', 'plus']);
    expect(plans[1]).toMatchObject({
      name: 'Business Premium',
      monthlyKobo: 1_500_000,
      yearlyKobo: 15_300_000,
      features: { leadsPerMonth: null, priorityInSearch: true, premiumBadge: true },
    });
    expect(plans[2]).toMatchObject({ monthlyKobo: 3_500_000, yearlyKobo: 35_700_000 });
    expect(plans[2].features).toMatchObject({ featuredOnCategoryPages: true, earlyPayoutRequests: true });
    expect(plans[0].features.leadsPerMonth).toBe(10);
  });

  it('lets only verified businesses buy a plan', async () => {
    const customer = await signUpVerified(h);
    const artisan = await signUpVerified(h, { role: 'artisan' });
    const body = { plan: 'premium', interval: 'monthly' };
    await h.http
      .post('/api/v1/subscriptions/me/checkout')
      .set(bearer(customer.accessToken))
      .send(body)
      .expect(403);
    await h.http
      .post('/api/v1/subscriptions/me/checkout')
      .set(bearer(artisan.accessToken))
      .send(body)
      .expect(403);
    await h.http.post('/api/v1/subscriptions/me/checkout').send(body).expect(401);

    const { owner } = await liveBusiness(h);
    const early = await h.http
      .post('/api/v1/subscriptions/me/checkout')
      .set(bearer(owner.accessToken))
      .send(body)
      .expect(422);
    expect(early.body.code).toBe('not_verified');
    await h.http
      .post('/api/v1/subscriptions/me/checkout')
      .set(bearer(owner.accessToken))
      .send({ plan: 'free', interval: 'monthly' })
      .expect(422);
  });

  it('asks the owner to verify a phone before opening the payment page', async () => {
    const { owner } = await verifiedBusiness(h, admin, { phone: null });
    const invoice = await checkout(h, owner, 'premium');
    const open = () =>
      h.http.post(`/api/v1/payments/${invoice.paymentId}/checkout`).set(bearer(owner.accessToken));
    const refused = await open().expect(403);
    expect(refused.body.code).toBe('phone_required');

    await verifyPhone(h, owner, '08035550199');
    const opened = await open().expect(200);
    expect(opened.body.data.customer.phone).toBe('+2348035550199');
  });

  it('switches Premium on when the invoice is paid and puts the business first in search', async () => {
    // The rival signed up first, so on equal terms it comes first.
    await verifiedBusiness(h, admin, { fullName: 'Kemi Bello', name: 'OceanClean Rivals' });
    const { owner } = await verifiedBusiness(h, admin);
    expect((await search('oceanclean')).map((r) => r.name)).toEqual([
      'OceanClean Rivals',
      'OceanClean Facility Services',
    ]);

    const fresh = await planOverview(h, owner);
    expect(fresh).toMatchObject({
      plan: 'free',
      status: 'free',
      leads: { used: 0, limit: 10 },
      openInvoice: null,
    });

    const invoice = await checkout(h, owner, 'premium');
    expect(invoice).toMatchObject({ amountKobo: 1_500_000, creditKobo: 0, status: 'open', kind: 'new' });
    const payment = (
      await h.http.get(`/api/v1/payments/${invoice.paymentId}`).set(bearer(owner.accessToken)).expect(200)
    ).body.data;
    expect(payment).toMatchObject({ purpose: 'subscription', invoiceId: invoice.id, jobId: null });
    // Unpaid, nothing changes yet.
    expect((await planOverview(h, owner)).openInvoice).toMatchObject({ id: invoice.id });

    // Someone else can't pay or see it.
    const stranger = await signUpVerified(h);
    await h.http
      .post(`/api/v1/payments/${invoice.paymentId}/checkout`)
      .set(bearer(stranger.accessToken))
      .expect(403);

    await payByCheckout(h, owner, invoice.paymentId);
    const paid = await planOverview(h, owner);
    const periodEnd = addPeriod(new Date(paid.history[0].periodStart), 'monthly');
    expect(paid).toMatchObject({
      plan: 'premium',
      status: 'active',
      interval: 'monthly',
      renewsAt: periodEnd.toISOString(),
      leads: { limit: null },
      openInvoice: null,
    });
    expect(paid.history[0]).toMatchObject({ status: 'paid', amountKobo: 1_500_000 });
    expect((await notices(owner))[0]).toMatchObject({ type: 'plan_activated' });

    // Now the paying business comes first and shows its badge.
    const results = await search('oceanclean');
    expect(results.map((r) => r.name)).toEqual(['OceanClean Facility Services', 'OceanClean Rivals']);
    expect(results[0]).toMatchObject({ plan: 'premium', featured: false });
    const page = (await h.http.get('/api/v1/businesses/me').set(bearer(owner.accessToken)).expect(200)).body
      .data;
    expect(page.plan).toBe('premium');
    expect(page.checklist).toContainEqual({ step: 'premium', status: 'done' });

    // Paying the same plan twice is refused.
    const again = await h.http
      .post('/api/v1/subscriptions/me/checkout')
      .set(bearer(owner.accessToken))
      .send({ plan: 'premium', interval: 'monthly' })
      .expect(409);
    expect(again.body.code).toBe('already_on_plan');
  });

  it('ranks Plus above Premium', async () => {
    const premium = await verifiedBusiness(h, admin, { name: 'OceanClean Premium' });
    const plus = await verifiedBusiness(h, admin, { fullName: 'Kemi Bello', name: 'OceanClean Plus' });
    await buyPlan(h, premium.owner, 'premium');
    await buyPlan(h, plus.owner, 'plus');
    const results = await search('oceanclean');
    expect(results.map((r) => [r.name, r.plan, r.featured])).toEqual([
      ['OceanClean Plus', 'plus', true],
      ['OceanClean Premium', 'premium', false],
    ]);
  });

  it('sends a renewal link a week before the period ends and carries the plan on when it is paid', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    await buyPlan(h, owner, 'premium');
    const first = await planOverview(h, owner);
    const end = new Date(first.currentPeriodEnd);
    const daysLeft = Math.floor((end.getTime() - h.clock.now().getTime()) / (DAY_SECONDS * 1000));

    await later(daysLeft - 8, owner);
    expect((await planOverview(h, owner)).openInvoice).toBeNull();

    await later(2, owner);
    const due = await planOverview(h, owner);
    expect(due.openInvoice).toMatchObject({
      kind: 'renewal',
      amountKobo: 1_500_000,
      dueAt: end.toISOString(),
      periodStart: end.toISOString(),
    });
    expect((await notices(owner))[0]).toMatchObject({ type: 'plan_renewal_due' });
    // The timer doesn't raise a second invoice while one is unpaid.
    await later(1, owner);
    expect(
      (await planOverview(h, owner)).history.filter((i: { status: string }) => i.status === 'open'),
    ).toHaveLength(1);

    await payByCheckout(h, owner, due.openInvoice.paymentId);
    const renewed = await planOverview(h, owner);
    expect(renewed).toMatchObject({
      status: 'active',
      currentPeriodEnd: addPeriod(end, 'monthly').toISOString(),
      openInvoice: null,
    });
    expect((await notices(owner))[0]).toMatchObject({ type: 'plan_renewed' });
  });

  it('keeps the plan for a 7-day grace period when the renewal is unpaid, then goes back to Free', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    await buyPlan(h, owner, 'premium');
    const end = new Date((await planOverview(h, owner)).currentPeriodEnd);
    const days = Math.ceil((end.getTime() - h.clock.now().getTime()) / (DAY_SECONDS * 1000));

    await later(days, owner);
    const grace = await planOverview(h, owner);
    expect(grace).toMatchObject({ plan: 'premium', status: 'grace' });
    expect(new Date(grace.graceEndsAt).getTime() - end.getTime()).toBe(7 * DAY_SECONDS * 1000);
    expect((await notices(owner))[0]).toMatchObject({ type: 'plan_overdue' });
    expect((await search('oceanclean'))[0]).toMatchObject({ plan: 'premium' });
    const unpaid = grace.openInvoice.paymentId as string;

    await later(7, owner);
    const lapsed = await planOverview(h, owner);
    expect(lapsed).toMatchObject({ plan: 'free', status: 'free', openInvoice: null, leads: { limit: 10 } });
    expect((await notices(owner))[0]).toMatchObject({ type: 'plan_ended' });
    expect((await search('oceanclean'))[0]).toMatchObject({ plan: 'free' });
    // The old renewal link can no longer be paid.
    const stale = await h.http.get(`/api/v1/payments/${unpaid}`).set(bearer(owner.accessToken)).expect(200);
    expect(stale.body.data.status).toBe('cancelled');
    await h.http.post(`/api/v1/payments/${unpaid}/checkout`).set(bearer(owner.accessToken)).expect(409);

    // The business can buy again from Free.
    await buyPlan(h, owner, 'plus');
    expect(await planOverview(h, owner)).toMatchObject({ plan: 'plus', status: 'active' });
  });

  it('takes a renewal paid during the grace period from the end of the old period', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    await buyPlan(h, owner, 'premium');
    const end = new Date((await planOverview(h, owner)).currentPeriodEnd);
    const days = Math.ceil((end.getTime() - h.clock.now().getTime()) / (DAY_SECONDS * 1000));
    await later(days + 3, owner);
    const grace = await planOverview(h, owner);
    expect(grace.status).toBe('grace');
    await payByCheckout(h, owner, grace.openInvoice.paymentId);
    expect(await planOverview(h, owner)).toMatchObject({
      status: 'active',
      graceEndsAt: null,
      currentPeriodEnd: addPeriod(end, 'monthly').toISOString(),
    });
  });

  it('cancels at the end of the period, and can take the cancellation back', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    const auth = bearer(owner.accessToken);
    await h.http.post('/api/v1/subscriptions/me/cancel').set(auth).expect(409);
    await buyPlan(h, owner, 'premium');

    const cancelled = (await h.http.post('/api/v1/subscriptions/me/cancel').set(auth).expect(200)).body.data;
    expect(cancelled).toMatchObject({ plan: 'premium', cancelAtPeriodEnd: true, renewsAt: null });
    const resumed = (await h.http.post('/api/v1/subscriptions/me/resume').set(auth).expect(200)).body.data;
    expect(resumed).toMatchObject({ cancelAtPeriodEnd: false, renewsAt: cancelled.currentPeriodEnd });
    await h.http.post('/api/v1/subscriptions/me/cancel').set(auth).expect(200);

    // No renewal invoice for a cancelled plan, and it ends with the period.
    const end = new Date(cancelled.currentPeriodEnd);
    const days = Math.ceil((end.getTime() - h.clock.now().getTime()) / (DAY_SECONDS * 1000));
    await later(days - 3, owner);
    expect((await planOverview(h, owner)).openInvoice).toBeNull();
    await later(3, owner);
    expect(await planOverview(h, owner)).toMatchObject({ plan: 'free', status: 'free' });
  });

  it('gives credit for unused time when moving up, and makes moves down wait', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    await buyPlan(h, owner, 'premium');
    await later(10, owner);

    const same = await h.http
      .post('/api/v1/subscriptions/me/checkout')
      .set(bearer(owner.accessToken))
      .send({ plan: 'premium', interval: 'monthly' })
      .expect(409);
    expect(same.body.code).toBe('already_on_plan');

    const upgrade = await checkout(h, owner, 'plus');
    expect(upgrade.creditKobo).toBeGreaterThan(0);
    expect(upgrade.creditKobo).toBeLessThan(1_500_000);
    expect(upgrade.amountKobo).toBe(3_500_000 - upgrade.creditKobo);
    await payByCheckout(h, owner, upgrade.paymentId);
    const plus = await planOverview(h, owner);
    expect(plus).toMatchObject({ plan: 'plus', status: 'active' });
    expect(plus.currentPeriodEnd).toBe(addPeriod(h.clock.now(), 'monthly').toISOString());

    const cheaper = await h.http
      .post('/api/v1/subscriptions/me/checkout')
      .set(bearer(owner.accessToken))
      .send({ plan: 'premium', interval: 'yearly' })
      .expect(422);
    expect(cheaper.body.code).toBe('downgrade_at_period_end');
  });

  it('replaces an unpaid invoice when the business picks another plan', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    const first = await checkout(h, owner, 'premium');
    const second = await checkout(h, owner, 'plus', 'yearly');
    expect(second.amountKobo).toBe(35_700_000);
    const old = await h.http
      .get(`/api/v1/payments/${first.paymentId}`)
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(old.body.data.status).toBe('cancelled');
    expect((await planOverview(h, owner)).openInvoice.id).toBe(second.id);
  });

  it('sends a short payment back and asks for the full amount on the same invoice', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    const invoice = await checkout(h, owner, 'premium');
    const opened = await h.http
      .post(`/api/v1/payments/${invoice.paymentId}/checkout`)
      .set(bearer(owner.accessToken))
      .expect(200);
    h.payaza.pay(opened.body.data.reference, 1_000_000);
    await h.http
      .post(`/api/v1/payments/${invoice.paymentId}/verify`)
      .set(bearer(owner.accessToken))
      .expect(200);

    const still = await planOverview(h, owner);
    expect(still.plan).toBe('free');
    expect(still.openInvoice.id).toBe(invoice.id);
    expect(still.openInvoice.paymentId).not.toBe(invoice.paymentId);
    await payByCheckout(h, owner, still.openInvoice.paymentId);
    expect((await planOverview(h, owner)).plan).toBe('premium');
  });

  it('lets admin change prices for new invoices, with a signed record', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    const before = await checkout(h, owner, 'premium');

    await h.http
      .put('/api/v1/admin/subscriptions/plans/premium')
      .set(bearer(owner.accessToken))
      .send({ monthlyKobo: 2_000_000, yearlyDiscountPercent: 20 })
      .expect(403);
    await h.http
      .put('/api/v1/admin/subscriptions/plans/free')
      .set(bearer(admin.accessToken))
      .send({ monthlyKobo: 2_000_000, yearlyDiscountPercent: 20 })
      .expect(422);
    const changed = await h.http
      .put('/api/v1/admin/subscriptions/plans/premium')
      .set(bearer(admin.accessToken))
      .send({ monthlyKobo: 2_000_000, yearlyDiscountPercent: 20 })
      .expect(200);
    expect(changed.body.data).toMatchObject({ monthlyKobo: 2_000_000, yearlyKobo: 19_200_000 });

    // The unpaid invoice keeps its price; a new one uses the new price.
    expect((await planOverview(h, owner)).openInvoice).toMatchObject({
      id: before.id,
      amountKobo: 1_500_000,
    });
    expect((await checkout(h, owner, 'premium')).amountKobo).toBe(2_000_000);

    const record = await h.http
      .get(`/api/v1/admin/decisions?subjectId=${admin.userId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(record.body.data[0]).toMatchObject({
      action: 'subscriptions.price_changed',
      intact: true,
      details: { plan: 'premium', fromMonthlyKobo: 1_500_000, toMonthlyKobo: 2_000_000 },
    });

    await buyPlan(h, owner, 'premium');
    const list = await h.http
      .get('/api/v1/admin/subscriptions?status=active')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({
        ownerId: owner.userId,
        businessName: 'OceanClean Facility Services',
        plan: 'premium',
      }),
    ]);
    await h.http.get('/api/v1/admin/subscriptions').set(bearer(owner.accessToken)).expect(403);
  });
});
