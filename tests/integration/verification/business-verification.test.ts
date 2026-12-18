import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { liveBusiness } from '../../helpers/businesses.js';
import { PDF } from '../../doubles/in-memory-object-storage.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { NEAR } from '../../helpers/marketplace.js';
import { addCaseDocument, applyForVerification, REQUIRED_DOCUMENTS } from '../../helpers/verification.js';

const DAY_SECONDS = 24 * 60 * 60;

describe('business verification', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  const mine = (owner: SignedInUser) =>
    h.http.get('/api/v1/verification/me').set(bearer(owner.accessToken)).expect(200);
  // Access tokens are short-lived, so after moving the clock on the test refreshes the session like the app does.
  const refresh = async (user: SignedInUser) => {
    const res = await h.http
      .post('/api/v1/auth/token/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(200);
    user.accessToken = res.body.data.accessToken;
    user.refreshToken = res.body.data.refreshToken;
  };
  const search = async (q: string) =>
    (
      await h.http
        .get('/api/v1/discovery/search')
        .query({ q, lat: NEAR[0]!.latitude, lng: NEAR[0]!.longitude })
        .expect(200)
    ).body.data.results as Record<string, unknown>[];

  it('takes documents, applies, and shows the verified badge once admin approves', async () => {
    const { owner } = await liveBusiness(h);
    const auth = bearer(owner.accessToken);
    expect((await mine(owner)).body.data).toMatchObject({ status: 'not_started', documents: [] });

    const early = await h.http.post('/api/v1/verification/me/submit').set(auth).expect(409);
    expect(early.body.code).toBe('case_status');

    const draft = await addCaseDocument(h, owner, 'owner_id');
    expect(draft).toMatchObject({ status: 'draft', missingDocuments: ['business_proof', 'location_proof'] });
    const missing = await h.http.post('/api/v1/verification/me/submit').set(auth).expect(422);
    expect(missing.body.code).toBe('documents_missing');

    await addCaseDocument(h, owner, 'business_proof');
    await addCaseDocument(h, owner, 'location_proof');
    const sent = (await h.http.post('/api/v1/verification/me/submit').set(auth).expect(200)).body.data;
    expect(sent).toMatchObject({ status: 'pending', missingDocuments: [] });
    expect(sent.reference).toMatch(/^VC-/);

    // Nothing can change while AskMico checks it.
    const locked = await h.http
      .delete(`/api/v1/verification/me/documents/${sent.documents[0].id}`)
      .set(auth)
      .expect(409);
    expect(locked.body.code).toBe('case_status');

    const admin = await signInAdmin(h);
    const adminAuth = bearer(admin.accessToken);
    const queue = await h.http
      .get('/api/v1/admin/verification/cases?status=pending')
      .set(adminAuth)
      .expect(200);
    expect(queue.body.data).toHaveLength(1);
    expect(queue.body.data[0]).toMatchObject({
      id: sent.id,
      subjectType: 'sole_business',
      name: 'OceanClean Facility Services',
      area: 'Lekki Phase 1',
    });
    expect(queue.body.counts).toMatchObject({ pending: 1 });

    const detail = (
      await h.http.get(`/api/v1/admin/verification/cases/${sent.id}`).set(adminAuth).expect(200)
    ).body.data;
    expect(detail.subject).toMatchObject({ ownerName: 'Bisi Adeyemi', contactRoute: 'in_app' });
    expect(detail.documents.map((doc: { kind: string }) => doc.kind)).toEqual([...REQUIRED_DOCUMENTS]);

    for (const doc of detail.documents) {
      await h.http
        .post(`/api/v1/admin/verification/cases/${sent.id}/documents/${doc.id}/review`)
        .set(adminAuth)
        .send({ status: 'accepted' })
        .expect(200);
    }
    await h.http
      .post(`/api/v1/admin/verification/cases/${sent.id}/field-check`)
      .set(adminAuth)
      .send({ needed: false })
      .expect(200);

    const noReason = await h.http
      .post(`/api/v1/admin/verification/cases/${sent.id}/decision`)
      .set(adminAuth)
      .send({ decision: 'rejected' })
      .expect(422);
    expect(noReason.body.code).toBe('reason_required');

    expect((await search('oceanclean'))[0]).toMatchObject({ verified: false });
    const decided = await h.http
      .post(`/api/v1/admin/verification/cases/${sent.id}/decision`)
      .set(adminAuth)
      .send({ decision: 'approved' })
      .expect(200);
    expect(decided.body.data).toMatchObject({ status: 'approved', outcome: { decision: 'approved' } });

    expect((await search('oceanclean'))[0]).toMatchObject({ verified: true, idVerified: true });
    const page = (await h.http.get('/api/v1/businesses/me').set(auth).expect(200)).body.data;
    expect(page.verifiedAt).not.toBeNull();
    expect(page.checklist).toContainEqual({ step: 'verification', status: 'done' });

    const record = await h.http
      .get(`/api/v1/admin/decisions?subjectId=${sent.id}`)
      .set(adminAuth)
      .expect(200);
    expect(record.body.data[0]).toMatchObject({
      action: 'verification.decided',
      intact: true,
      details: { decision: 'approved', subjectId: owner.userId },
    });

    const notices = (await h.http.get('/api/v1/notifications').set(auth).expect(200)).body.data;
    expect(notices[0]).toMatchObject({ type: 'verification_approved', data: { caseId: sent.id } });

    // A decided case can't be decided again, and a verified business can't open another.
    await h.http
      .post(`/api/v1/admin/verification/cases/${sent.id}/decision`)
      .set(adminAuth)
      .send({ decision: 'rejected', reason: 'Changed my mind.' })
      .expect(409);
    const ticket = await h.http
      .post('/api/v1/verification/me/documents/upload')
      .set(auth)
      .send({ contentType: 'application/pdf', size: PDF.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, PDF, 'application/pdf');
    const after = await h.http
      .post('/api/v1/verification/me/documents')
      .set(auth)
      .send({ kind: 'other', key: ticket.body.data.key })
      .expect(409);
    expect(after.body.code).toBe('case_status');
  });

  it('refuses to apply before the business page is live', async () => {
    await h.container.db.prisma.rateLimit.deleteMany();
    const owner = await signUpVerified(h, { role: 'sme' });
    for (const kind of REQUIRED_DOCUMENTS) await addCaseDocument(h, owner, kind);
    const res = await h.http
      .post('/api/v1/verification/me/submit')
      .set(bearer(owner.accessToken))
      .expect(422);
    expect(res.body.code).toBe('page_not_live');
  });

  it('sends a flagged document back for 14 days and takes the replacement', async () => {
    const { owner } = await liveBusiness(h);
    const auth = bearer(owner.accessToken);
    const caseId = await applyForVerification(h, owner);
    const admin = await signInAdmin(h);
    const adminAuth = bearer(admin.accessToken);

    const detail = (await h.http.get(`/api/v1/admin/verification/cases/${caseId}`).set(adminAuth).expect(200))
      .body.data;
    const proof = detail.documents.find((doc: { kind: string }) => doc.kind === 'business_proof');
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/documents/${proof.id}/review`)
      .set(adminAuth)
      .send({ status: 'replace' })
      .expect(422);
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/documents/${proof.id}/review`)
      .set(adminAuth)
      .send({ status: 'replace', note: 'The CAC certificate is cut off at the bottom.' })
      .expect(200);

    const view = (await mine(owner)).body.data;
    expect(view.status).toBe('needs_documents');
    expect(new Date(view.dueAt).getTime() - h.clock.now().getTime()).toBe(14 * DAY_SECONDS * 1000);
    expect(view.missingDocuments).toEqual(['business_proof']);
    expect(view.documents.find((doc: { id: string }) => doc.id === proof.id)).toMatchObject({
      status: 'replace',
      note: 'The CAC certificate is cut off at the bottom.',
    });
    const notices = (await h.http.get('/api/v1/notifications').set(auth).expect(200)).body.data;
    expect(notices[0]).toMatchObject({ type: 'verification_documents' });

    const blocked = await h.http.post('/api/v1/verification/me/submit').set(auth).expect(422);
    expect(blocked.body.code).toBe('documents_need_replacing');

    await h.http.delete(`/api/v1/verification/me/documents/${proof.id}`).set(auth).expect(204);
    await addCaseDocument(h, owner, 'business_proof');
    const resent = (await h.http.post('/api/v1/verification/me/submit').set(auth).expect(200)).body.data;
    expect(resent).toMatchObject({ status: 'pending', dueAt: null });
    expect(resent.timeline.map((entry: { kind: string }) => entry.kind)).toContain('resubmitted');
  });

  it('gives 14 days to correct, then the sweep closes the case', async () => {
    const { owner } = await liveBusiness(h);
    const caseId = await applyForVerification(h, owner);
    const admin = await signInAdmin(h);
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'review_required', reason: 'The utility bill is older than three months.' })
      .expect(200);
    expect((await mine(owner)).body.data).toMatchObject({
      status: 'review_required',
      outcome: { decision: 'review_required', reason: 'The utility bill is older than three months.' },
    });

    h.clock.advance(13 * DAY_SECONDS);
    await h.container.sweep();
    await refresh(owner);
    expect((await mine(owner)).body.data.status).toBe('review_required');

    h.clock.advance(2 * DAY_SECONDS);
    await h.container.sweep();
    await refresh(owner);
    const closed = (await mine(owner)).body.data;
    expect(closed).toMatchObject({ status: 'rejected', outcome: { decision: 'rejected' } });

    // After a rejection the business can start a fresh application.
    const fresh = await addCaseDocument(h, owner, 'owner_id');
    expect(fresh.status).toBe('draft');
    expect(fresh.id).not.toBe(caseId);
  });

  it('asks for new documents and drops the badge when a verified business changes its name', async () => {
    const { owner } = await liveBusiness(h);
    const caseId = await applyForVerification(h, owner);
    const admin = await signInAdmin(h);
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(bearer(admin.accessToken))
      .send({ decision: 'approved' })
      .expect(200);
    expect((await search('oceanclean'))[0]).toMatchObject({ verified: true });

    // The description isn't checked, so changing it keeps the badge.
    await h.http
      .patch('/api/v1/businesses/me')
      .set(bearer(owner.accessToken))
      .send({ description: 'Deep cleaning and fumigation for homes, offices and new builds across Lagos.' })
      .expect(200);
    expect((await mine(owner)).body.data.status).toBe('approved');

    await h.http
      .patch('/api/v1/businesses/me')
      .set(bearer(owner.accessToken))
      .send({ name: 'OceanClean Pro Services' })
      .expect(200);
    expect((await search('oceanclean'))[0]).toMatchObject({ verified: false });
    const view = (await mine(owner)).body.data;
    expect(view).toMatchObject({ id: caseId, status: 'review_required' });
    expect(view.dueAt).not.toBeNull();

    // New documents go on the same case and it goes back to admin.
    await addCaseDocument(h, owner, 'business_proof');
    const resent = await h.http
      .post('/api/v1/verification/me/submit')
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(resent.body.data).toMatchObject({ id: caseId, status: 'pending' });
  });

  it('keeps verification to its own people', async () => {
    const { owner } = await liveBusiness(h);
    const caseId = await applyForVerification(h, owner);
    const customer = await signUpVerified(h);

    await h.http.get('/api/v1/verification/me').set(bearer(customer.accessToken)).expect(403);
    await h.http.get('/api/v1/admin/verification/cases').set(bearer(owner.accessToken)).expect(403);
    await h.http.get(`/api/v1/admin/verification/cases/${caseId}`).set(bearer(owner.accessToken)).expect(403);
    await h.http.get('/api/v1/officer/dashboard').set(bearer(owner.accessToken)).expect(403);
    await h.http.get('/api/v1/verification/me').expect(401);

    // A document key from someone else's upload can't be attached.
    const other = await liveBusiness(h, { fullName: 'Kemi Bello', name: 'Kemi Cleaners' });
    const ticket = await h.http
      .post('/api/v1/verification/me/documents/upload')
      .set(bearer(other.owner.accessToken))
      .send({ contentType: 'application/pdf', size: 100 })
      .expect(201);
    const stolen = await h.http
      .post('/api/v1/verification/me/documents')
      .set(bearer(owner.accessToken))
      .send({ kind: 'other', key: ticket.body.data.key })
      .expect(422);
    expect(stolen.body.code).toBe('upload_invalid');
  });
});
