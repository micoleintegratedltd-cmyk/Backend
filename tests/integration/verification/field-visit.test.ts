import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { NEAR } from '../../helpers/marketplace.js';
import { addEvidence, applyForVerification, fieldOfficer } from '../../helpers/verification.js';

const HOUR_MS = 60 * 60 * 1000;
// Far from Lekki: Kano.
const KANO = { latitude: 12.0022, longitude: 8.592 };

describe('field verification visits', () => {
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

  const asAdmin = () => bearer(admin.accessToken);
  const asOfficer = (officer: SignedInUser) => bearer(officer.accessToken);
  const visitWindow = (daysAhead: number) => {
    const startsAt = new Date(h.clock.now().getTime() + daysAhead * 24 * HOUR_MS);
    return {
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 2 * HOUR_MS).toISOString(),
    };
  };
  const noticesOf = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body.data as {
      type: string;
    }[];

  // A live business that applied, with admin asking for a field check.
  async function caseNeedingVisit() {
    const { owner } = await liveBusiness(h);
    const caseId = await applyForVerification(h, owner);
    return { owner, caseId };
  }
  const fieldCheck = (caseId: string) =>
    h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/field-check`)
      .set(asAdmin())
      .send({ needed: true })
      .expect(200);

  it('runs a visit from assignment to the officer report and admin approval', async () => {
    const officer = await fieldOfficer(h, admin);
    const { owner, caseId } = await caseNeedingVisit();

    const assigned = (await fieldCheck(caseId)).body.data;
    expect(assigned).toMatchObject({ status: 'assigned', fieldCheck: true, officer: { id: officer.userId } });
    expect((await noticesOf(officer))[0]).toMatchObject({ type: 'case_assigned' });

    const board = (await h.http.get('/api/v1/officer/dashboard').set(asOfficer(officer)).expect(200)).body
      .data;
    expect(board.counts).toMatchObject({ assigned: 1, inProgress: 0, submitted: 0, decided: 0 });
    expect(board.needsAttention.map((row: { id: string }) => row.id)).toEqual([caseId]);

    // The officer sees the business but not its phone or email.
    const opened = (await h.http.get(`/api/v1/officer/cases/${caseId}`).set(asOfficer(officer)).expect(200))
      .body.data;
    expect(opened.subject).toMatchObject({ name: 'OceanClean Facility Services', contactRoute: 'in_app' });
    expect(JSON.stringify(opened)).not.toContain('08031234417');
    expect(JSON.stringify(opened)).not.toContain('hello@oceanclean.ng');

    // Starting before a visit is planned and confirmed isn't allowed.
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit/start`)
      .set(asOfficer(officer))
      .send({ correctPlace: true, providerPresent: true })
      .expect(409);

    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit`)
      .set(asOfficer(officer))
      .send({ ...visitWindow(2), message: 'I will come to the Lekki office.' })
      .expect(200);
    const proposed = (await h.http.get('/api/v1/verification/me').set(bearer(owner.accessToken)).expect(200))
      .body.data;
    expect(proposed).toMatchObject({
      status: 'visit_planned',
      visit: { status: 'proposed', officer: { firstName: 'Tunde', role: 'AskMico verification officer' } },
    });
    expect((await noticesOf(owner))[0]).toMatchObject({ type: 'verification_visit' });

    await h.http
      .post('/api/v1/verification/me/visit/reschedule')
      .set(bearer(owner.accessToken))
      .send({ note: 'Friday morning works better for us.' })
      .expect(200);
    expect((await noticesOf(officer))[0]).toMatchObject({ type: 'visit_change' });
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit/start`)
      .set(asOfficer(officer))
      .send({ correctPlace: true, providerPresent: true })
      .expect(409);

    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit`)
      .set(asOfficer(officer))
      .send(visitWindow(3))
      .expect(200);
    await h.http.post('/api/v1/verification/me/visit/confirm').set(bearer(owner.accessToken)).expect(200);
    expect((await noticesOf(officer))[0]).toMatchObject({ type: 'visit_confirmed' });
    // A confirmed visit can't be answered again.
    await h.http.post('/api/v1/verification/me/visit/confirm').set(bearer(owner.accessToken)).expect(409);

    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit/start`)
      .set(asOfficer(officer))
      .send({ correctPlace: true, providerPresent: true })
      .expect(200);

    // Submitting without notes and a photo is refused.
    const bare = await h.http
      .post(`/api/v1/officer/cases/${caseId}/submit`)
      .set(asOfficer(officer))
      .send({ finding: 'passed', confirm: true })
      .expect(422);
    expect(bare.body.code).toBe('findings_incomplete');

    await h.http
      .put(`/api/v1/officer/cases/${caseId}/findings`)
      .set(asOfficer(officer))
      .send({
        checks: [
          { item: 'Business name on signboard', result: 'match' },
          { item: 'Address', result: 'match', note: 'Same as on the page.' },
        ],
        notes: 'Office is real and staffed. Saw equipment in use.',
      })
      .expect(200);
    const photo = await addEvidence(h, officer, caseId);
    expect(photo.url).toBeTruthy();
    const extra = await addEvidence(h, officer, caseId, 'Wrong photo');
    await h.http
      .delete(`/api/v1/officer/cases/${caseId}/evidence/${extra.id}`)
      .set(asOfficer(officer))
      .expect(204);

    await h.http
      .post(`/api/v1/officer/cases/${caseId}/submit`)
      .set(asOfficer(officer))
      .send({ finding: 'passed' })
      .expect(422);
    const submitted = (
      await h.http
        .post(`/api/v1/officer/cases/${caseId}/submit`)
        .set(asOfficer(officer))
        .send({ finding: 'passed', confirm: true })
        .expect(200)
    ).body.data;
    expect(submitted).toMatchObject({ status: 'evidence_submitted', finding: 'passed' });
    expect(submitted.evidence).toHaveLength(1);

    // Admin wants one more photo: the case goes back to the officer.
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/rework`)
      .set(asAdmin())
      .send({ body: 'Add a photo of the CAC certificate on the wall.' })
      .expect(200);
    expect((await noticesOf(officer))[0]).toMatchObject({ type: 'case_rework' });
    await addEvidence(h, officer, caseId, 'CAC certificate');
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/submit`)
      .set(asOfficer(officer))
      .send({ finding: 'passed', confirm: true })
      .expect(200);

    const review = (await h.http.get(`/api/v1/admin/verification/cases/${caseId}`).set(asAdmin()).expect(200))
      .body.data;
    expect(review).toMatchObject({
      status: 'evidence_submitted',
      notes: 'Office is real and staffed. Saw equipment in use.',
      checks: [
        { item: 'Business name on signboard', result: 'match' },
        { item: 'Address', result: 'match' },
      ],
    });
    expect(review.evidence).toHaveLength(2);

    // The provider never sees the officer's notes or checks.
    const providerView = (
      await h.http.get('/api/v1/verification/me').set(bearer(owner.accessToken)).expect(200)
    ).body.data;
    expect(providerView).not.toHaveProperty('notes');
    expect(providerView).not.toHaveProperty('checks');
    expect(JSON.stringify(providerView)).not.toContain('Saw equipment in use');

    // Notes are stored encrypted.
    const [row] = await h.container.db.prisma.$queryRaw<{ notes: Buffer | null }[]>`
      SELECT notes_cipher AS notes FROM verification.cases WHERE id = ${caseId}::uuid`;
    expect(row!.notes).not.toBeNull();
    expect(row!.notes!.toString('utf8')).not.toContain('Saw equipment');

    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(asAdmin())
      .send({ decision: 'approved' })
      .expect(200);
    expect((await noticesOf(officer))[0]).toMatchObject({ type: 'case_outcome' });
    const history = (
      await h.http.get('/api/v1/officer/cases?group=history').set(asOfficer(officer)).expect(200)
    ).body.data;
    expect(history.map((row: { id: string }) => row.id)).toEqual([caseId]);
  });

  it('waits for admin when no officer works near the business, then takes a manual assignment', async () => {
    const far = await fieldOfficer(h, admin, { basePoint: KANO, areas: ['Nassarawa'] });
    const { caseId } = await caseNeedingVisit();

    const waiting = (await fieldCheck(caseId)).body.data;
    expect(waiting).toMatchObject({ status: 'awaiting_officer', officer: null });
    expect(waiting.history.map((entry: { kind: string }) => entry.kind)).toContain('no_officer_nearby');

    const customer = await signUpVerified(h);
    const notOfficer = await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/assign`)
      .set(asAdmin())
      .send({ officerId: customer.userId })
      .expect(422);
    expect(notOfficer.body.code).toBe('not_an_officer');

    const given = await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/assign`)
      .set(asAdmin())
      .send({ officerId: far.userId, instructions: 'Travel budget approved for this one.' })
      .expect(200);
    expect(given.body.data).toMatchObject({
      status: 'assigned',
      officer: { id: far.userId },
      instructions: 'Travel budget approved for this one.',
    });
  });

  it('assigns the least busy officer nearby and skips officers at capacity', async () => {
    const busy = await fieldOfficer(h, admin, { basePoint: NEAR[0], capacity: 1 });
    const second = await fieldOfficer(h, admin, { basePoint: NEAR[3], capacity: 1 });

    const first = await caseNeedingVisit();
    const one = (await fieldCheck(first.caseId)).body.data;
    expect(one.officer.id).toBe(busy.userId);

    const next = await liveBusiness(h, { fullName: 'Kemi Bello', name: 'Kemi Cleaners' });
    const nextCase = await applyForVerification(h, next.owner);
    const two = (await fieldCheck(nextCase)).body.data;
    expect(two.officer.id).toBe(second.userId);

    const officers = (await h.http.get('/api/v1/admin/verification/officers').set(asAdmin()).expect(200)).body
      .data;
    expect(officers).toHaveLength(2);
    expect(
      officers.every(
        (o: { activeCases: number; atCapacity: boolean }) => o.activeCases === 1 && o.atCapacity,
      ),
    ).toBe(true);
  });

  it('pauses a case when the officer reports a concern until admin lets it go on', async () => {
    const officer = await fieldOfficer(h, admin);
    const { caseId } = await caseNeedingVisit();
    await fieldCheck(caseId);

    await h.http
      .post(`/api/v1/officer/cases/${caseId}/questions`)
      .set(asOfficer(officer))
      .send({ body: 'Is the warehouse in scope or only the office?' })
      .expect(201);
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/concerns`)
      .set(asOfficer(officer))
      .send({ kind: 'unclear', body: 'The address on the page has no street number.' })
      .expect(200);
    const paused = (await h.http.get(`/api/v1/admin/verification/cases/${caseId}`).set(asAdmin()).expect(200))
      .body.data;
    expect(paused.status).toBe('paused');
    expect(paused.history.map((entry: { kind: string }) => entry.kind)).toEqual(
      expect.arrayContaining(['question', 'concern_unclear']),
    );

    // A paused officer can't plan a visit until admin answers.
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit`)
      .set(asOfficer(officer))
      .send(visitWindow(1))
      .expect(409);

    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/answers`)
      .set(asAdmin())
      .send({ body: 'Office only. The number is 14.' })
      .expect(201);
    const resumed = await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/resume`)
      .set(asAdmin())
      .send({ body: 'Go ahead.' })
      .expect(200);
    expect(resumed.body.data).toMatchObject({ status: 'assigned', officer: { id: officer.userId } });
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit`)
      .set(asOfficer(officer))
      .send(visitWindow(1))
      .expect(200);
  });

  it('keeps each officer to their own cases', async () => {
    const mine = await fieldOfficer(h, admin);
    const other = await fieldOfficer(h, admin, { basePoint: KANO, areas: [] });
    const { owner, caseId } = await caseNeedingVisit();
    await fieldCheck(caseId);

    await h.http.get(`/api/v1/officer/cases/${caseId}`).set(asOfficer(mine)).expect(200);
    await h.http.get(`/api/v1/officer/cases/${caseId}`).set(asOfficer(other)).expect(404);
    await h.http
      .put(`/api/v1/officer/cases/${caseId}/findings`)
      .set(asOfficer(other))
      .send({ notes: 'Not my case.' })
      .expect(404);
    expect((await h.http.get('/api/v1/officer/cases').set(asOfficer(other)).expect(200)).body.data).toEqual(
      [],
    );

    // Officers aren't admins, and providers aren't officers.
    await h.http.get('/api/v1/admin/verification/cases').set(asOfficer(mine)).expect(403);
    await h.http.get('/api/v1/officer/cases').set(bearer(owner.accessToken)).expect(403);
  });

  it('only makes ordinary accounts officers, and switching one off signs them out', async () => {
    const { owner } = await liveBusiness(h);
    const clash = await h.http
      .post('/api/v1/admin/verification/officers')
      .set(asAdmin())
      .send({ email: owner.email })
      .expect(422);
    expect(clash.body.code).toBe('role_clash');
    await h.http
      .post('/api/v1/admin/verification/officers')
      .set(asAdmin())
      .send({ email: 'nobody@askmico.test' })
      .expect(404);

    const officer = await fieldOfficer(h, admin);
    await h.http
      .patch(`/api/v1/admin/verification/officers/${officer.userId}`)
      .set(asAdmin())
      .send({ active: false })
      .expect(200);
    await h.http.get('/api/v1/officer/dashboard').set(asOfficer(officer)).expect(401);

    const record = await h.http
      .get(`/api/v1/admin/decisions?subjectId=${officer.userId}`)
      .set(asAdmin())
      .expect(200);
    expect(record.body.data.map((entry: { action: string }) => entry.action).sort()).toEqual([
      'verification.officer_added',
      'verification.officer_updated',
    ]);
  });
});
