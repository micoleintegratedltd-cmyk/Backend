import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activeStaff } from '../../helpers/agencies.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { completedJob, paidJob } from '../../helpers/jobs.js';
import { readyCustomer } from '../../helpers/marketplace.js';

// Reads each file out of a zip by walking its local headers.
function unzip(archive: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  let at = 0;
  while (archive.readUInt32LE(at) === 0x04034b50) {
    const packedSize = archive.readUInt32LE(at + 18);
    const nameLength = archive.readUInt16LE(at + 26);
    const start = at + 30 + nameLength;
    const name = archive.subarray(at + 30, start).toString('utf8');
    files[name] = inflateRawSync(archive.subarray(start, start + packedSize)).toString('utf8');
    at = start + packedSize;
  }
  return files;
}

describe('agency finance report', () => {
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

  it('adds up earnings, fees, the VAT in them and money still held, and lists finished jobs', async () => {
    const admin = await signInAdmin(h);
    await h.http.put('/api/v1/admin/payments/fees/agency').set(as(admin)).send({ percent: 10 }).expect(200);
    const { member: accountant } = await activeStaff(h, owner, 'accountant', 'Ada Okafor');
    const { jobId } = await completedJob(h, customer, owner);
    const underWay = await paidJob(h, customer, owner);
    const month = lagosMonth();

    const summary = (
      await h.http.get('/api/v1/agency/finance/summary').query({ month }).set(as(accountant)).expect(200)
    ).body.data;
    // ₦30,000 paid for the finished job, 10% to AskMico with 7.5% VAT inside it; ₦30,000 held for the other.
    expect(summary).toMatchObject({
      grossKobo: 3_000_000,
      feesKobo: 300_000,
      feeVatKobo: 20_930,
      earnedKobo: 2_700_000,
      heldKobo: 3_000_000,
      jobsCompleted: 1,
      jobsUnderWay: 1,
    });

    const days = (await h.http.get('/api/v1/agency/finance/summary').set(as(owner)).expect(200)).body.data;
    expect(days).toMatchObject({ earnedKobo: 2_700_000, jobsCompleted: 1 });

    const jobs = (
      await h.http.get('/api/v1/agency/finance/jobs').query({ month }).set(as(accountant)).expect(200)
    ).body.data;
    expect(jobs).toEqual([
      expect.objectContaining({
        id: jobId,
        agreedTotalKobo: 3_000_000,
        earnedKobo: 2_700_000,
        feeKobo: 300_000,
      }),
    ]);
    expect(jobs.map((job: { id: string }) => job.id)).not.toContain(underWay.jobId);

    // Another month has nothing in it.
    const empty = (
      await h.http
        .get('/api/v1/agency/finance/summary')
        .query({ month: '2020-01' })
        .set(as(owner))
        .expect(200)
    ).body.data;
    expect(empty).toMatchObject({ earnedKobo: 0, feesKobo: 0, jobsCompleted: 0 });
  });

  it('exports the month as a zip of CSV files', async () => {
    await completedJob(h, customer, owner);
    const month = lagosMonth();

    await h.http.get('/api/v1/agency/finance/export').set(as(owner)).expect(422);
    const res = await h.http
      .get('/api/v1/agency/finance/export')
      .query({ month })
      .set(as(owner))
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('application/zip');
    expect(res.headers['content-disposition']).toContain(`askmico-${month}.zip`);

    const files = unzip(res.body as Buffer);
    expect(Object.keys(files)).toEqual([
      `summary-${month}.csv`,
      `statement-${month}.csv`,
      `completed-jobs-${month}.csv`,
    ]);
    const summary = files[`summary-${month}.csv`]!.trim().split('\n');
    expect(summary[0]).toContain('earned_naira');
    expect(summary[1]).toContain('30000');
    expect(files[`completed-jobs-${month}.csv`]!.trim().split('\n')).toHaveLength(2);
  });

  it('keeps the report from staff without finance access', async () => {
    const { member: worker } = await activeStaff(h, owner, 'worker', 'Emeka Nwosu');
    for (const path of ['summary', 'jobs', `export?month=${lagosMonth()}`]) {
      await h.http.get(`/api/v1/agency/finance/${path}`).set(as(worker)).expect(403);
      await h.http.get(`/api/v1/agency/finance/${path}`).set(as(customer)).expect(403);
    }
  });

  it('lets the agency owner rate the customer after the job', async () => {
    const { jobId } = await completedJob(h, customer, owner);
    const review = await h.http
      .post('/api/v1/reviews')
      .set(as(owner))
      .send({ jobId, overall: 5, tags: ['clear_instructions', 'respectful'], text: 'Easy to work with.' })
      .expect(201);
    expect(review.body.data).toMatchObject({ jobId, overall: 5 });
  });
});
