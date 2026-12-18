import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin } from '../../helpers/identity.js';
import { act, completedJob, openJob, quoteBody, type JobView } from '../../helpers/jobs.js';
import { readyCustomer } from '../../helpers/marketplace.js';
import { addBankAccount } from '../../helpers/payments.js';

describe('business jobs', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('takes a sole business from a customer request to its payout, at the sole business fee', async () => {
    const admin = await signInAdmin(h);
    await h.http
      .put('/api/v1/admin/payments/fees/sole_business')
      .set(bearer(admin.accessToken))
      .send({ percent: 8 })
      .expect(200);
    await h.http
      .put('/api/v1/admin/payments/fees/artisan')
      .set(bearer(admin.accessToken))
      .send({ percent: 40 })
      .expect(200);

    const customer = await readyCustomer(h);
    const { owner } = await liveBusiness(h);
    await addBankAccount(h, owner);

    const { jobId } = await completedJob(h, customer, owner);

    const payout = await h.container.db.prisma.payout.findFirstOrThrow({
      where: { jobId, purpose: 'earnings' },
    });
    expect(payout.recipientId).toBe(owner.userId);
    // The job was ₦30,000; at 8% the business gets ₦27,600.
    expect(Number(payout.amountKobo)).toBe(2_760_000);

    const listing = (await h.http.get(`/api/v1/discovery/providers/${owner.userId}`).expect(200)).body.data;
    expect(listing.completedJobs).toBe(1);
  });

  it('lets an agency take a job too', async () => {
    const customer = await readyCustomer(h);
    const { owner } = await liveBusiness(h, { role: 'agency', name: 'BrightHands Agency' });
    await addBankAccount(h, owner);
    const { jobId } = await completedJob(h, customer, owner);
    const payout = await h.container.db.prisma.payout.findFirstOrThrow({
      where: { jobId, purpose: 'earnings' },
    });
    expect(payout.recipientId).toBe(owner.userId);
    expect(Number(payout.amountKobo)).toBe(3_000_000);
  });

  it('lists every quote the business sent, grouped by where it stands', async () => {
    const customer = await readyCustomer(h);
    const { owner } = await liveBusiness(h);
    const { job } = await openJob(h, customer, owner);
    await act(h, owner, job.id, '/quotes', quoteBody(h)).expect(201);

    const quotes = async (status: string): Promise<JobView[]> =>
      (await h.http.get('/api/v1/jobs/quotes').query({ status }).set(bearer(owner.accessToken)).expect(200))
        .body.data as JobView[];
    const open = await quotes('open');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      id: job.id,
      latestQuote: { version: 1, status: 'sent', totalKobo: 3_000_000 },
    });
    expect(open[0]!.sentAt).toBeTruthy();
    expect(await quotes('accepted')).toHaveLength(0);
    await h.http.get('/api/v1/jobs/quotes').set(bearer(customer.accessToken)).expect(403);
  });

  it('gives a monthly statement as JSON and as a CSV download', async () => {
    const customer = await readyCustomer(h);
    const { owner } = await liveBusiness(h);
    await addBankAccount(h, owner);
    await completedJob(h, customer, owner);
    const month = h.clock.now().toISOString().slice(0, 7);
    const auth = bearer(owner.accessToken);

    const json = (await h.http.get('/api/v1/banking/statements').query({ month }).set(auth).expect(200)).body
      .data;
    expect(json).toMatchObject({ month, earnedKobo: 3_000_000 });
    expect(json.lines[0]).toMatchObject({ kind: 'earning', amountKobo: 3_000_000 });

    const csv = await h.http
      .get('/api/v1/banking/statements')
      .query({ month, format: 'csv' })
      .set(auth)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain(`askmico-statement-${month}.csv`);
    expect(csv.text.split('\n')[0]).toBe('date,type,job,description,amount_naira');
    expect(csv.text).toContain(',earning,');
    expect(csv.text).toContain(',30000');

    await h.http.get('/api/v1/banking/statements').query({ month: '2026-13' }).set(auth).expect(422);
    await h.http
      .get('/api/v1/banking/statements')
      .query({ month })
      .set(bearer(customer.accessToken))
      .expect(403);
  });
});
