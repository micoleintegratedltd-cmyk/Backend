import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified } from '../../helpers/identity.js';
import { completedJob } from '../../helpers/jobs.js';
import { readyCustomer } from '../../helpers/marketplace.js';
import { addBankAccount } from '../../helpers/payments.js';

describe('AskMico fees by kind of payee', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('starts every payee at 0% and lets only admins change a rate, with a signed record', async () => {
    const admin = await signInAdmin(h);
    const list = await h.http.get('/api/v1/admin/payments/fees').set(bearer(admin.accessToken)).expect(200);
    expect(
      list.body.data.map((rate: { payee: string; percent: number }) => [rate.payee, rate.percent]),
    ).toEqual([
      ['artisan', 0],
      ['sole_business', 0],
      ['agency', 0],
      ['vendor', 0],
    ]);

    const changed = await h.http
      .put('/api/v1/admin/payments/fees/sole_business')
      .set(bearer(admin.accessToken))
      .send({ percent: 7.5 })
      .expect(200);
    expect(changed.body.data).toMatchObject({
      payee: 'sole_business',
      percent: 7.5,
      updatedBy: admin.userId,
    });

    await h.http
      .put('/api/v1/admin/payments/fees/agency')
      .set(bearer(admin.accessToken))
      .send({ percent: 51 })
      .expect(422);
    await h.http
      .put('/api/v1/admin/payments/fees/agency')
      .set(bearer(admin.accessToken))
      .send({ percent: 2.125 })
      .expect(422);
    await h.http
      .put('/api/v1/admin/payments/fees/landlord')
      .set(bearer(admin.accessToken))
      .send({ percent: 1 })
      .expect(422);

    const someone = await signUpVerified(h, { role: 'sme' });
    await h.http.get('/api/v1/admin/payments/fees').set(bearer(someone.accessToken)).expect(403);

    const decision = await h.container.db.prisma.adminDecision.findFirstOrThrow({
      where: { action: 'payments.fee_changed' },
    });
    expect(decision.record).toMatchObject({
      details: { payee: 'sole_business', fromBasisPoints: 0, toBasisPoints: 750 },
    });
  });

  it('takes the artisan rate when an artisan is paid, and only that rate', async () => {
    const admin = await signInAdmin(h);
    await h.http
      .put('/api/v1/admin/payments/fees/artisan')
      .set(bearer(admin.accessToken))
      .send({ percent: 10 });
    await h.http
      .put('/api/v1/admin/payments/fees/agency')
      .set(bearer(admin.accessToken))
      .send({ percent: 40 });
    const customer = await readyCustomer(h);
    const { artisan } = await verifiedArtisan(h);
    await addBankAccount(h, artisan);

    const { jobId } = await completedJob(h, customer, artisan);

    const payout = await h.container.db.prisma.payout.findFirstOrThrow({
      where: { jobId, purpose: 'earnings' },
    });
    // The job was ₦30,000, so the artisan gets ₦27,000 and AskMico keeps ₦3,000.
    expect(Number(payout.amountKobo)).toBe(2_700_000);
  });
});
