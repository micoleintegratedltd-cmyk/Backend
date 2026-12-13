import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { attachDocument, completeArtisanApplication, uploadDocument } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified } from '../../helpers/identity.js';

describe('documents, submission and admin review (P3–P5, H0)', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('tracks the four onboarding steps from sign-up to verified', async () => {
    const fresh = await signUpVerified(h, { role: 'artisan' });
    const start = await h.http.get('/api/v1/artisans/me/progress').set(bearer(fresh.accessToken)).expect(200);
    expect(start.body.data).toMatchObject({ done: 1, total: 4, percent: 25, status: 'draft' });

    const { artisan, auth } = await completeArtisanApplication(h);
    const ready = await h.http.get('/api/v1/artisans/me/progress').set(auth).expect(200);
    expect(ready.body.data.steps.map((s: { state: string }) => s.state)).toEqual([
      'done',
      'done',
      'done',
      'not_started',
    ]);

    const overview = await h.http.get('/api/v1/artisans/me/application').set(auth).expect(200);
    expect(overview.body.data).toMatchObject({
      canSubmit: true,
      sectionsComplete: 3,
      summary: {
        name: 'Seun Badmus',
        trade: 'Carpentry',
        yearsOfExperience: 7,
        serviceAreas: ['Ikeja', 'Maryland', 'Yaba'],
        dateOfBirth: '1989-06-14',
        nin: '4928 •••• 354',
        workshopAddress: 'Plot 14, Aromire St, Ikeja',
        idType: 'nin_slip',
        selfie: 'clear',
        certificates: 1,
      },
    });

    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({}).expect(422);
    const submitted = await h.http
      .post('/api/v1/artisans/me/application/submit')
      .set(auth)
      .send({ confirm: true })
      .expect(200);
    expect(submitted.body.data.status).toBe('submitted');
    expect(submitted.body.data.timeline.map((t: { state: string }) => t.state)).toEqual([
      'done',
      'in_progress',
      'pending',
    ]);

    const admin = await signInAdmin(h);
    const queue = await h.http.get('/api/v1/admin/artisans').set(bearer(admin.accessToken)).expect(200);
    expect(queue.body.data).toMatchObject([
      { userId: artisan.userId, trade: 'Carpentry', kycStatus: 'clear' },
    ]);

    const approved = await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'approved' })
      .expect(201);
    expect(approved.body.data).toMatchObject({
      decision: 'approved',
      signatureAlgorithm: 'ML-DSA-65',
      signatureValid: true,
    });

    const done = await h.http.get('/api/v1/artisans/me/progress').set(auth).expect(200);
    expect(done.body.data).toMatchObject({ done: 4, percent: 100, status: 'approved' });
    expect(h.mailer.sent.at(-1)?.subject).toBe('You are verified on AskMico');
    expect(h.sms.sent.at(-1)?.body).toContain('verified');
  });

  it('refuses to submit with missing sections and lists what is missing', async () => {
    const artisan = await signUpVerified(h, { role: 'artisan' });
    const res = await h.http
      .post('/api/v1/artisans/me/application/submit')
      .set(bearer(artisan.accessToken))
      .send({ confirm: true })
      .expect(422);
    expect(res.body.code).toBe('application_incomplete');
    const missing = res.body.errors.map((d: { path: string }) => d.path);
    expect(missing).toEqual(expect.arrayContaining(['bio', 'firstName', 'phone', 'id_front', 'selfie']));
  });

  it('replaces single-slot documents, caps certificates and locks everything once submitted', async () => {
    const { artisan, auth } = await completeArtisanApplication(h);
    const before = (await h.http.get('/api/v1/artisans/me/documents').set(auth)).body.data;
    const oldFront = before.find((d: { kind: string }) => d.kind === 'id_front');

    await attachDocument(h, artisan, 'id_front');
    const after = (await h.http.get('/api/v1/artisans/me/documents').set(auth)).body.data;
    expect(after.filter((d: { kind: string }) => d.kind === 'id_front')).toHaveLength(1);
    expect(h.storage.deleted.some((key) => oldFront.url.includes(key))).toBe(true);

    for (let i = 0; i < 4; i += 1) await attachDocument(h, artisan, 'certificate');
    const capped = await uploadDocument(h, artisan, 'certificate');
    expect(capped.status).toBe(422);
    expect(capped.body.code).toBe('certificate_limit');

    // Removing a certificate frees its slot and deletes the file.
    const certificates = (await h.http.get('/api/v1/artisans/me/documents').set(auth)).body.data.filter(
      (d: { kind: string }) => d.kind === 'certificate',
    );
    await h.http.delete(`/api/v1/artisans/me/documents/${certificates[0].id}`).set(auth).expect(204);
    await h.http.delete(`/api/v1/artisans/me/documents/${certificates[0].id}`).set(auth).expect(404);
    await attachDocument(h, artisan, 'certificate');

    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);
    const locked = await h.http
      .post('/api/v1/artisans/me/documents/upload')
      .set(auth)
      .send({ contentType: 'application/pdf', size: 1000 })
      .expect(409);
    expect(locked.body.code).toBe('application_locked');
    await h.http.delete(`/api/v1/artisans/me/documents/${certificates[1].id}`).set(auth).expect(409);
    const details = await h.http.get('/api/v1/artisans/me/verification').set(auth).expect(200);
    expect(details.body.data).toMatchObject({ firstName: expect.any(String) });
    await h.http
      .patch('/api/v1/artisans/me/verification')
      .set(auth)
      .send({ alternatePhone: '+2348000000000' })
      .expect(409);
    await h.http.patch('/api/v1/artisans/me/profile').set(auth).send({ startingPrice: 18000 }).expect(200);
  });

  it('lets an admin reject with a reason, after which the artisan can fix and resubmit', async () => {
    const { artisan, auth } = await completeArtisanApplication(h);
    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);
    const admin = bearer((await signInAdmin(h)).accessToken);

    await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(admin)
      .send({ decision: 'rejected' })
      .expect(422);
    await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(admin)
      .send({ decision: 'rejected', reason: 'The ID photo is blurry.' })
      .expect(201);
    await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(admin)
      .send({ decision: 'approved' })
      .expect(409);

    const overview = await h.http.get('/api/v1/artisans/me/application').set(auth).expect(200);
    expect(overview.body.data).toMatchObject({
      status: 'rejected',
      rejectionReason: 'The ID photo is blurry.',
      canSubmit: true,
    });
    expect(h.mailer.sent.at(-1)?.text).toContain('The ID photo is blurry.');

    await attachDocument(h, artisan, 'id_front');
    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);

    const detail = await h.http.get(`/api/v1/admin/artisans/${artisan.userId}`).set(admin).expect(200);
    expect(detail.body.data).toMatchObject({
      status: 'submitted',
      verification: { firstName: 'Seun', lastName: 'Badmus' },
      kyc: { status: 'clear' },
      reviews: [{ decision: 'rejected', signatureValid: true }],
    });
    expect(detail.body.data.documents.length).toBeGreaterThan(0);
  });

  it('detects a tampered review record', async () => {
    const { artisan, auth } = await completeArtisanApplication(h);
    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);
    const admin = bearer((await signInAdmin(h)).accessToken);
    await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(admin)
      .send({ decision: 'approved' })
      .expect(201);

    const review = await h.container.db.prisma.applicationReview.findFirstOrThrow({
      where: { userId: artisan.userId },
    });
    await h.container.db.prisma.applicationReview.update({
      where: { id: review.id },
      data: { record: { ...(review.record as object), decision: 'rejected' } },
    });
    const detail = await h.http.get(`/api/v1/admin/artisans/${artisan.userId}`).set(admin).expect(200);
    expect(detail.body.data.reviews[0].signatureValid).toBe(false);
  });

  it('will not approve an artisan whose identity check failed', async () => {
    const { artisan, auth } = await completeArtisanApplication(h);
    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);
    await h.container.db.prisma.kycCheck.updateMany({
      where: { userId: artisan.userId },
      data: { status: 'block' },
    });
    const admin = bearer((await signInAdmin(h)).accessToken);
    const res = await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(admin)
      .send({ decision: 'approved' })
      .expect(422);
    expect(res.body.code).toBe('kyc_not_passed');
  });

  it('keeps the review queue for admins', async () => {
    const artisan = await signUpVerified(h, { role: 'artisan' });
    await h.http.get('/api/v1/admin/artisans').set(bearer(artisan.accessToken)).expect(403);
  });
});
