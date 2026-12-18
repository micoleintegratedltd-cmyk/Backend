import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, refreshSession, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { postProject, readyCustomer } from '../../helpers/marketplace.js';
import { buyPlan, planOverview, verifiedBusiness } from '../../helpers/subscriptions.js';

const DAY_SECONDS = 24 * 60 * 60;

describe('monthly lead limit', () => {
  let h: Harness;
  let admin: SignedInUser;
  let customer: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    // Mid-month in Lagos, so a few days on stays in the same month.
    h.clock.set(new Date('2026-12-10T09:00:00Z'));
    admin = await signInAdmin(h);
    customer = await readyCustomer(h);
  });
  afterAll(() => h.close());

  // Sends the provider a project request and has them accept it, which takes a lead.
  const takeLead = async (provider: SignedInUser, n: number, status = 201) => {
    await h.container.db.prisma.rateLimit.deleteMany();
    const title = `Fix leaking kitchen sink ${n}`;
    const tomorrow = new Date(h.clock.now().getTime() + DAY_SECONDS * 1000).toISOString().slice(0, 10);
    const posted = await postProject(h, customer, {
      providerId: provider.userId,
      title,
      preferredDate: tomorrow,
    });
    expect(posted.status).toBe(201);
    const inbox = await h.http
      .get('/api/v1/artisans/me/requests')
      .set(bearer(provider.accessToken))
      .expect(200);
    const request = inbox.body.data.find((item: { title: string }) => item.title === title);
    return h.http
      .post('/api/v1/jobs')
      .set(bearer(provider.accessToken))
      .send({ requestId: request.id })
      .expect(status);
  };

  it('stops a Free business at 10 leads a month and lets it carry on after upgrading', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    for (let n = 1; n <= 10; n += 1) await takeLead(owner, n);
    expect((await planOverview(h, owner)).leads).toEqual({ month: '2026-12', used: 10, limit: 10 });

    const refused = await takeLead(owner, 11, 422);
    expect(refused.body.code).toBe('lead_limit');
    // Nothing changed: the request is still waiting and no job or lead was used.
    const inbox = await h.http
      .get('/api/v1/artisans/me/requests?status=pending')
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(inbox.body.data.map((r: { title: string }) => r.title)).toEqual(['Fix leaking kitchen sink 11']);
    expect((await planOverview(h, owner)).leads.used).toBe(10);

    await buyPlan(h, owner, 'premium');
    const request = inbox.body.data[0] as { id: string };
    await h.http
      .post('/api/v1/jobs')
      .set(bearer(owner.accessToken))
      .send({ requestId: request.id })
      .expect(201);
    expect((await planOverview(h, owner)).leads).toMatchObject({ limit: null });
  });

  it('starts counting again in a new Lagos month', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    for (let n = 1; n <= 10; n += 1) await takeLead(owner, n);
    await takeLead(owner, 11, 422);

    // 2027-01-01 00:30 in Lagos is still 31 December in UTC.
    h.clock.set(new Date('2026-12-31T23:30:00Z'));
    for (const user of [owner, customer]) await refreshSession(h, user);
    await takeLead(owner, 12);
    expect((await planOverview(h, owner)).leads).toEqual({ month: '2027-01', used: 1, limit: 10 });
  });

  it('never limits artisans', async () => {
    const { artisan } = await verifiedArtisan(h, {}, admin);
    for (let n = 1; n <= 11; n += 1) await takeLead(artisan, n);
  });
});
