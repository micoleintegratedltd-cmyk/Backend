import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { completeArtisanApplication } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { addEvidence, fieldOfficer } from '../../helpers/verification.js';

describe('artisan verification cases', () => {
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

  async function submittedArtisan() {
    const result = await completeArtisanApplication(h);
    await h.http
      .post('/api/v1/artisans/me/application/submit')
      .set(result.auth)
      .send({ confirm: true })
      .expect(200);
    const queue = await h.http
      .get('/api/v1/admin/verification/cases?status=pending')
      .set(bearer(admin.accessToken))
      .expect(200);
    const row = queue.body.data.find((c: { subjectId: string }) => c.subjectId === result.artisan.userId);
    return { ...result, caseId: row.id as string };
  }
  const application = (auth: Record<string, string>) =>
    h.http.get('/api/v1/artisans/me/application').set(auth).expect(200);
  const verificationNotices = async (auth: Record<string, string>) =>
    (
      (await h.http.get('/api/v1/notifications').set(auth).expect(200)).body.data as { type: string }[]
    ).filter((notice) => notice.type.startsWith('verification_'));

  it('opens a case when an artisan applies and approves the application from the case', async () => {
    const { artisan, auth, caseId } = await submittedArtisan();

    const detail = (
      await h.http
        .get(`/api/v1/admin/verification/cases/${caseId}`)
        .set(bearer(admin.accessToken))
        .expect(200)
    ).body.data;
    expect(detail).toMatchObject({ subjectType: 'artisan', status: 'pending', subject: { area: 'Ikeja' } });
    // The artisan's application documents show on the case.
    expect(detail.documents.some((doc: { status: string }) => doc.status === 'on_file')).toBe(true);

    // Artisans apply through their application, not here.
    const refused = await h.http
      .post('/api/v1/verification/me/documents/upload')
      .set(auth)
      .send({ contentType: 'application/pdf', size: 100 })
      .expect(403);
    expect(refused.body.code).toBe('role_required');
    expect((await h.http.get('/api/v1/verification/me').set(auth).expect(200)).body.data).toMatchObject({
      id: caseId,
      status: 'pending',
    });

    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'approved' })
      .expect(200);
    expect((await application(auth)).body.data.status).toBe('approved');
    expect((await verificationNotices(auth)).map((notice) => notice.type)).toEqual(['verification_approved']);
    // One email about it: the application's own, not a second one from the case.
    const decisionMails = h.mailer.sent
      .filter((mail) => mail.to === artisan.email && /approved/.test(mail.tag ?? ''))
      .map((mail) => mail.tag);
    expect(decisionMails).toEqual(['artisan_approved']);

    // The old review screen can't decide it a second time.
    await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'rejected', reason: 'Too late.' })
      .expect(409);
  });

  it('follows a decision made on the artisan review screen', async () => {
    const { artisan, auth, caseId } = await submittedArtisan();
    await h.http
      .post(`/api/v1/admin/artisans/${artisan.userId}/review`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'rejected', reason: 'The ID photo is blurry.' })
      .expect(201);

    const view = (await h.http.get('/api/v1/verification/me').set(auth).expect(200)).body.data;
    expect(view).toMatchObject({
      id: caseId,
      status: 'rejected',
      outcome: { decision: 'rejected', reason: 'The ID photo is blurry.' },
    });
    // The artisan sees why in the app, not only by email.
    expect(await verificationNotices(auth)).toEqual([
      expect.objectContaining({
        type: 'verification_rejected',
        body: 'The ID photo is blurry.',
        data: { caseId },
      }),
    ]);

    // Applying again opens a fresh case.
    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);
    const fresh = (await h.http.get('/api/v1/verification/me').set(auth).expect(200)).body.data;
    expect(fresh.status).toBe('pending');
    expect(fresh.id).not.toBe(caseId);
  });

  it('turns a correction request into a rejected application the artisan can fix and send again', async () => {
    const { auth, caseId } = await submittedArtisan();
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'review_required', reason: 'Add a clearer certificate.' })
      .expect(200);
    expect((await application(auth)).body.data).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Add a clearer certificate.',
      canSubmit: true,
    });

    await h.http.post('/api/v1/artisans/me/application/submit').set(auth).send({ confirm: true }).expect(200);
    const reopened = (await h.http.get('/api/v1/verification/me').set(auth).expect(200)).body.data;
    expect(reopened).toMatchObject({ id: caseId, status: 'pending', dueAt: null });
  });

  it('sends an officer to the workshop and approves the artisan after the visit', async () => {
    const officer = await fieldOfficer(h, admin, { basePoint: { latitude: 6.6018, longitude: 3.3515 } });
    const { auth, caseId } = await submittedArtisan();
    const adminAuth = bearer(admin.accessToken);

    const assigned = await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/field-check`)
      .set(adminAuth)
      .send({ needed: true })
      .expect(200);
    expect(assigned.body.data.officer.id).toBe(officer.userId);

    const startsAt = new Date(h.clock.now().getTime() + 24 * 60 * 60 * 1000);
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit`)
      .set(bearer(officer.accessToken))
      .send({ startsAt, endsAt: new Date(startsAt.getTime() + 60 * 60 * 1000) })
      .expect(200);
    await h.http.post('/api/v1/verification/me/visit/confirm').set(auth).expect(200);
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit/start`)
      .set(bearer(officer.accessToken))
      .send({ correctPlace: true, providerPresent: true })
      .expect(200);
    await h.http
      .put(`/api/v1/officer/cases/${caseId}/findings`)
      .set(bearer(officer.accessToken))
      .send({ notes: 'Workshop matches the address. Tools and finished doors on site.' })
      .expect(200);
    await addEvidence(h, officer, caseId, 'Workshop');
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/submit`)
      .set(bearer(officer.accessToken))
      .send({ finding: 'passed', confirm: true })
      .expect(200);

    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(adminAuth)
      .send({ decision: 'approved' })
      .expect(200);
    expect((await application(auth)).body.data.status).toBe('approved');
  });
});
