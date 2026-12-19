import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activeStaff } from '../../helpers/agencies.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, type SignedInUser } from '../../helpers/identity.js';
import { completedJob } from '../../helpers/jobs.js';
import { readyCustomer } from '../../helpers/marketplace.js';

describe('agency accountant', () => {
  let h: Harness;
  let owner: SignedInUser;
  let customer: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    ({ owner } = await liveBusiness(h, { role: 'agency', name: 'PrimeCare Facility Agency' }));
    customer = await readyCustomer(h);
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const lagosMonth = () => new Date(h.clock.now().getTime() + 60 * 60 * 1000).toISOString().slice(0, 7);

  it('sees the money and nothing else, and can leave the owner notes', async () => {
    const { member: accountant } = await activeStaff(h, owner, 'accountant', 'Ada Okafor');
    const { jobId } = await completedJob(h, customer, owner);

    const earnings = await h.http.get('/api/v1/agency/finance/earnings').set(as(accountant)).expect(200);
    expect(earnings.body.data.earnedKobo).toBe(3_000_000);
    const statement = await h.http
      .get('/api/v1/agency/finance/statements')
      .query({ month: lagosMonth() })
      .set(as(accountant))
      .expect(200);
    expect(statement.body.data.lines.length).toBeGreaterThan(0);
    const csv = await h.http
      .get('/api/v1/agency/finance/statements')
      .query({ month: lagosMonth(), format: 'csv' })
      .set(as(accountant))
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const payouts = await h.http.get('/api/v1/agency/finance/payouts').set(as(accountant)).expect(200);
    expect(payouts.body.data).toEqual(expect.any(Array));

    const trail = (await h.http.get(`/api/v1/agency/finance/jobs/${jobId}`).set(as(accountant)).expect(200))
      .body.data;
    expect(trail).toMatchObject({ job: { status: 'completed' }, heldKobo: 0 });
    expect(trail.payments[0]).toMatchObject({
      purpose: 'deposit',
      status: 'succeeded',
      amountKobo: 3_000_000,
    });

    await h.http
      .post('/api/v1/agency/finance/notes')
      .set(as(accountant))
      .send({ body: 'The fumigation job is missing a receipt.', jobId })
      .expect(201);
    const notices = (await h.http.get('/api/v1/notifications').set(as(owner)).expect(200)).body.data;
    expect(notices[0]).toMatchObject({ type: 'finance_note', data: { jobId } });
    const notes = (await h.http.get('/api/v1/agency/finance/notes').set(as(owner)).expect(200)).body.data;
    expect(notes[0]).toMatchObject({ body: 'The fumigation job is missing a receipt.', jobId });

    // No staff, roles or assignments for the accountant.
    await h.http.get('/api/v1/agency/staff').set(as(accountant)).expect(403);
    await h.http.get('/api/v1/agency/roles').set(as(accountant)).expect(403);
    await h.http.get(`/api/v1/agency/jobs/${jobId}`).set(as(accountant)).expect(403);
  });

  it('keeps the money from everyone else', async () => {
    const { member: worker } = await activeStaff(h, owner, 'worker', 'Emeka Nwosu');
    const { member: admin } = await activeStaff(h, owner, 'admin', 'Kunle Ajayi');
    const { member: accountant, staffId } = await activeStaff(h, owner, 'accountant', 'Ada Okafor');
    const { jobId } = await completedJob(h, customer, owner);

    for (const user of [worker, admin]) {
      const refused = await h.http.get('/api/v1/agency/finance/earnings').set(as(user)).expect(403);
      expect(refused.body.code).toBe('permission_required');
    }
    await h.http.get('/api/v1/agency/finance/earnings').set(as(customer)).expect(403);
    await h.http.get('/api/v1/agency/finance/earnings').set(as(owner)).expect(200);

    // Another agency can't follow this job's money.
    const rival = await liveBusiness(h, { role: 'agency', fullName: 'Kemi Bello', name: 'Rival Agency' });
    await h.http.get(`/api/v1/agency/finance/jobs/${jobId}`).set(as(rival.owner)).expect(403);

    // Deactivated, the accountant loses access.
    await h.http.post(`/api/v1/agency/staff/${staffId}/deactivate`).set(as(owner)).expect(200);
    await h.http.get('/api/v1/agency/finance/earnings').set(as(accountant)).expect(403);
  });
});
