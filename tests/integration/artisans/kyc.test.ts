import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeKycProvider } from '../../doubles/fake-kyc-provider.js';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

const NIN = '49281234354';
const SELFIE = JPEG.toString('base64');
const KYC_BODY = { nin: NIN, selfieImage: SELFIE, livenessImages: Array.from({ length: 6 }, () => SELFIE) };

const DETAILS = {
  firstName: 'Seun',
  lastName: 'Badmus',
  dateOfBirth: '1989-06-14',
  gender: 'male',
  alternatePhone: '+2348090000000',
  workshop: {
    state: 'Lagos',
    area: 'Ikeja',
    line: 'Plot 14, Aromire St',
    landmark: 'Near the filling station',
    coordinates: { latitude: 6.6, longitude: 3.35 },
  },
};

describe('verification info and Smile ID identity check (P2, P3)', () => {
  let h: Harness;
  let artisan: SignedInUser;
  let auth: { Authorization: string };

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    artisan = await signUpVerified(h, { role: 'artisan' });
    auth = bearer(artisan.accessToken);
  });
  afterAll(() => h.close());

  const webhook = (
    body: object,
    timestamp = h.clock.now().toISOString(),
    signature = FakeKycProvider.sign(timestamp),
  ) =>
    h.http
      .post('/api/v1/webhooks/smile-id')
      .set('Response-Signature', signature)
      .set('Response-Timestamp', timestamp)
      .send(body);

  const startCheck = async () => {
    await h.http.patch('/api/v1/artisans/me/verification').set(auth).send(DETAILS).expect(200);
    const res = await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(202);
    return res.body.data as { id: string; status: string; nin: string };
  };

  it('saves personal details encrypted', async () => {
    const res = await h.http.patch('/api/v1/artisans/me/verification').set(auth).send(DETAILS).expect(200);
    expect(res.body.data).toMatchObject(DETAILS);

    const row = await h.container.db.prisma.artisanVerification.findUniqueOrThrow({
      where: { userId: artisan.userId },
    });
    const stored = JSON.stringify(row);
    expect(stored).not.toContain('Badmus');
    expect(stored).not.toContain('Aromire');
    expect(row.workshopArea).toBe('Ikeja');

    const young = await h.http
      .patch('/api/v1/artisans/me/verification')
      .set(auth)
      .send({ dateOfBirth: '2012-01-01' })
      .expect(422);
    expect(young.body.code).toBe('too_young');
  });

  it('sends the NIN and selfie to Smile ID and keeps only a masked NIN', async () => {
    const check = await startCheck();
    expect(check).toMatchObject({ status: 'pending', nin: '4928 •••• 354' });

    const [job] = h.kyc.submitted;
    expect(job).toMatchObject({
      nin: NIN,
      givenNames: 'Seun',
      lastName: 'Badmus',
      email: artisan.email,
      checkId: check.id,
    });
    expect(job!.liveness).toHaveLength(6);

    const tables = await h.container.db.prisma.$queryRaw<{ dump: string }[]>`
      SELECT (SELECT json_agg(k)::text FROM artisans.kyc_checks k) || (SELECT json_agg(v)::text FROM artisans.verifications v) AS dump`;
    expect(tables[0]!.dump).not.toContain(NIN);
    // Random ids and ciphertext can contain these digits by chance, so look for them as readable text only.
    expect(tables[0]!.dump).not.toMatch(/"4928|4928 /);

    const again = await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(409);
    expect(again.body.code).toBe('kyc_in_progress');
  });

  it('needs personal details and real camera images first', async () => {
    const early = await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(422);
    expect(early.body.code).toBe('verification_incomplete');

    await h.http.patch('/api/v1/artisans/me/verification').set(auth).send(DETAILS).expect(200);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, ...Array(200).fill(1)]).toString('base64');
    const bad = await h.http
      .post('/api/v1/artisans/me/kyc')
      .set(auth)
      .send({ ...KYC_BODY, selfieImage: png })
      .expect(422);
    expect(bad.body.code).toBe('selfie_invalid');
    await h.http
      .post('/api/v1/artisans/me/kyc')
      .set(auth)
      .send({ ...KYC_BODY, nin: '123' })
      .expect(422);
    expect(h.kyc.submitted).toHaveLength(0);
  });

  it('records the verdict from a signed webhook once Smile ID confirms the job', async () => {
    const check = await startCheck();
    const body = {
      status: 'clear',
      reason: null,
      message: 'Verification successful',
      partner_params: { check_id: check.id, job_id: 'job-1' },
    };

    const early = await webhook(body).expect(409);
    expect(early.body.code).toBe('kyc_not_ready');

    h.kyc.finish('job-1', null);
    const statuses: string[] = [];
    h.container.events.subscribe('artisans.kyc_completed', ({ status }) => {
      statuses.push(status);
    });
    await webhook(body).expect(200);
    await webhook({ ...body, status: 'block' }).expect(200);

    const latest = await h.http.get('/api/v1/artisans/me/kyc').set(auth).expect(200);
    expect(latest.body.data).toMatchObject({ status: 'clear', nin: '4928 •••• 354' });
    expect(statuses).toEqual(['clear']);

    const passed = await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(409);
    expect(passed.body.code).toBe('kyc_passed');
    const rename = await h.http
      .patch('/api/v1/artisans/me/verification')
      .set(auth)
      .send({ lastName: 'Other' })
      .expect(409);
    expect(rename.body.code).toBe('verified_details_locked');
  });

  it("prefers Smile ID's own verdict over the webhook body", async () => {
    const check = await startCheck();
    h.kyc.finish('job-1', 'block');
    await webhook({ status: 'clear', partner_params: { check_id: check.id } }).expect(200);
    const latest = await h.http.get('/api/v1/artisans/me/kyc').set(auth).expect(200);
    expect(latest.body.data.status).toBe('block');

    h.kyc.finish('job-2', null);
    await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(202);
  });

  it('rejects unsigned, forged and stale webhooks', async () => {
    const check = await startCheck();
    h.kyc.finish('job-1', 'clear');
    const body = { status: 'clear', partner_params: { check_id: check.id } };

    await h.http.post('/api/v1/webhooks/smile-id').send(body).expect(401);
    await webhook(body, h.clock.now().toISOString(), 'Zm9yZ2Vk').expect(401);
    const stale = new Date(h.clock.now().getTime() - 60 * 60 * 1000).toISOString();
    await webhook(body, stale).expect(401);

    const latest = await h.http.get('/api/v1/artisans/me/kyc').set(auth).expect(200);
    expect(latest.body.data.status).toBe('pending');
  });

  it('marks the check failed when Smile ID is unreachable, so the artisan can retry', async () => {
    await h.http.patch('/api/v1/artisans/me/verification').set(auth).send(DETAILS).expect(200);
    h.kyc.failNext = true;
    await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(503);
    const latest = await h.http.get('/api/v1/artisans/me/kyc').set(auth).expect(200);
    expect(latest.body.data).toMatchObject({ status: 'error', reason: 'submission_failed' });
    await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(202);
  });

  it('caps paid checks at three a day', async () => {
    await h.http.patch('/api/v1/artisans/me/verification').set(auth).send(DETAILS).expect(200);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(202);
      h.kyc.finish(`job-${attempt}`, 'block');
      const check = (await h.http.get('/api/v1/artisans/me/kyc').set(auth)).body.data;
      await webhook({ partner_params: { check_id: check.id } }).expect(200);
    }
    await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(429);
  });
});
