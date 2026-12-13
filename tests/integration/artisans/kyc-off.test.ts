import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KYC_BODY, completeArtisanApplication } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified } from '../../helpers/identity.js';

describe('artisan application with the identity check switched off', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness({ kyc: 'off' });
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('drops the identity check step from onboarding', async () => {
    const fresh = await signUpVerified(h, { role: 'artisan' });
    const progress = await h.http
      .get('/api/v1/artisans/me/progress')
      .set(bearer(fresh.accessToken))
      .expect(200);
    expect(progress.body.data).toMatchObject({ identityCheckRequired: false, done: 1, total: 3 });
    expect(progress.body.data.steps.map((s: { key: string }) => s.key)).toEqual([
      'email',
      'basic_profile',
      'documents_review',
    ]);
  });

  it('lets an artisan submit and an admin approve without a Smile ID check', async () => {
    const { artisan, auth } = await completeArtisanApplication(h, { skipKyc: true });

    const overview = await h.http.get('/api/v1/artisans/me/application').set(auth).expect(200);
    expect(overview.body.data).toMatchObject({
      identityCheckRequired: false,
      canSubmit: true,
      sectionsComplete: 3,
      summary: { nin: null, selfie: null },
    });

    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);
    const admin = await signInAdmin(h);
    const review = await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'approved' })
      .expect(201);
    expect(review.body.data.decision).toBe('approved');

    const listed = await h.http.get(`/api/v1/discovery/providers/${artisan.userId}`).expect(200);
    expect(listed.body.data).toMatchObject({ verified: true });
  });

  it('refuses to start a check and ignores Smile ID callbacks', async () => {
    const { auth } = await completeArtisanApplication(h, { skipKyc: true });
    const started = await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(503);
    expect(started.body.code).toBe('kyc_switched_off');
    expect(h.kyc.submitted).toHaveLength(0);

    await h.http
      .post('/api/v1/webhooks/smile-id')
      .set('Response-Signature', 'anything')
      .set('Response-Timestamp', new Date().toISOString())
      .send({ status: 'clear' })
      .expect(401);
  });
});
