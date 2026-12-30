import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { addEvidence, applyForVerification, fieldOfficer } from '../../helpers/verification.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe('field officer tools', () => {
  let h: Harness;
  let admin: SignedInUser;
  let officer: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    officer = await fieldOfficer(h, admin);
  });
  afterAll(() => h.close());

  const asAdmin = () => bearer(admin.accessToken);
  const asOfficer = () => bearer(officer.accessToken);
  type ChecklistEntry = { item: string; result: string | null; note: string | null };
  type OfficerCase = { status: string; dueAt: string | null; details: unknown; checklist: ChecklistEntry[] };
  const officerCase = async (caseId: string) =>
    (await h.http.get(`/api/v1/officer/cases/${caseId}`).set(asOfficer()).expect(200)).body
      .data as OfficerCase;
  type Slot = { startsAt: string; endsAt: string };
  const slotsFor = async (caseId: string) =>
    (await h.http.get(`/api/v1/officer/cases/${caseId}/visit-slots`).set(asOfficer()).expect(200)).body.data
      .slots as Slot[];

  // A business case assigned to the officer, with its ID and CAC details filled in.
  async function assignedCase(fullName = 'Bisi Adeyemi', name = 'OceanClean Facility Services') {
    const { owner } = await liveBusiness(h, { fullName, name });
    await h.http
      .put('/api/v1/verification/me/details')
      .set(bearer(owner.accessToken))
      .send({
        idType: 'nin',
        idNumber: '12345678901',
        cacNumber: 'RC 1234567',
        address: '14 Admiralty Way, Lekki',
      })
      .expect(200);
    const caseId = await applyForVerification(h, owner);
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/field-check`)
      .set(asAdmin())
      .send({ needed: true })
      .expect(200);
    return { owner, caseId };
  }

  // Plans the first free time, has the provider confirm it and starts the visit.
  async function visitStarted(caseId: string, owner: SignedInUser) {
    const [slot] = await slotsFor(caseId);
    await h.http.post(`/api/v1/officer/cases/${caseId}/visit`).set(asOfficer()).send(slot).expect(200);
    await h.http.post('/api/v1/verification/me/visit/confirm').set(bearer(owner.accessToken)).expect(200);
    await h.http
      .post(`/api/v1/officer/cases/${caseId}/visit/start`)
      .set(asOfficer())
      .send({ correctPlace: true, providerPresent: true })
      .expect(200);
    return slot!;
  }

  async function submitted(caseId: string, title: string | null = 'Everything matched') {
    await h.http
      .put(`/api/v1/officer/cases/${caseId}/findings`)
      .set(asOfficer())
      .send({ checks: [{ item: 'business_name', result: 'match' }], notes: 'Office is real and staffed.' })
      .expect(200);
    await addEvidence(h, officer, caseId);
    return h.http
      .post(`/api/v1/officer/cases/${caseId}/submit`)
      .set(asOfficer())
      .send({ finding: 'passed', confirm: true, ...(title ? { title } : {}) })
      .expect(200);
  }

  it('gives the officer a checklist with hints and only takes checks from it', async () => {
    const { owner, caseId } = await assignedCase();
    const opened = await officerCase(caseId);
    expect(opened.details).toEqual({
      idType: 'nin',
      idEnding: '8901',
      cacNumber: 'RC1234567',
      address: '14 Admiralty Way, Lekki',
    });
    expect(opened.checklist.map((entry) => entry.item)).toEqual([
      'business_name',
      'address',
      'owner_present',
      'owner_id',
      'cac_certificate',
      'workspace',
      'tools',
    ]);
    expect(opened.checklist[0]).toMatchObject({
      label: 'Business name on signboard',
      hint: expect.stringContaining('signboard'),
      results: ['match', 'different', 'missing'],
      result: null,
    });

    await visitStarted(caseId, owner);
    const save = (checks: unknown[]) =>
      h.http.put(`/api/v1/officer/cases/${caseId}/findings`).set(asOfficer()).send({ checks });

    const offList = await save([{ item: 'swimming_pool', result: 'seen' }]).expect(422);
    expect(offList.body).toMatchObject({
      code: 'check_not_on_list',
      errors: [{ path: 'checks.swimming_pool' }],
    });
    // "workspace" is seen or not seen; it can't "match".
    expect((await save([{ item: 'workspace', result: 'match' }]).expect(422)).body.code).toBe(
      'check_not_on_list',
    );

    await save([
      { item: 'address', result: 'different', note: 'The office moved two streets away.' },
      { item: 'workspace', result: 'seen' },
    ]).expect(200);
    const saved = (await officerCase(caseId)).checklist;
    expect(saved.find((entry) => entry.item === 'address')).toMatchObject({
      result: 'different',
      note: 'The office moved two streets away.',
    });
    expect(saved.find((entry) => entry.item === 'workspace')).toMatchObject({ result: 'seen' });
    expect(saved.find((entry) => entry.item === 'tools')).toMatchObject({ result: null });
  });

  it("offers weekday visit times around the officer's other visits", async () => {
    const first = await assignedCase();
    const second = await assignedCase('Kemi Bello', 'Bright Homes Agency');

    const offered = await slotsFor(first.caseId);
    expect(offered.length).toBeGreaterThan(10);
    for (const slot of offered) {
      const start = new Date(new Date(slot.startsAt).getTime() + HOUR_MS);
      const end = new Date(new Date(slot.endsAt).getTime() + HOUR_MS);
      expect([0, 6]).not.toContain(start.getUTCDay());
      expect(start.getUTCHours()).toBeGreaterThanOrEqual(9);
      expect(end.getUTCHours() + end.getUTCMinutes() / 60).toBeLessThanOrEqual(17);
    }

    const booked = offered[0]!;
    await h.http
      .post(`/api/v1/officer/cases/${first.caseId}/visit`)
      .set(asOfficer())
      .send(booked)
      .expect(200);
    const forSecond = await slotsFor(second.caseId);
    expect(forSecond.map((slot) => slot.startsAt)).not.toContain(booked.startsAt);
    expect(forSecond).toHaveLength(offered.length - 1);
    // The case's own planned time can still be moved within the same list.
    expect((await slotsFor(first.caseId)).map((slot) => slot.startsAt)).toContain(booked.startsAt);

    // Another officer can't see this case's times.
    const other = await fieldOfficer(h, admin);
    await h.http
      .get(`/api/v1/officer/cases/${first.caseId}/visit-slots`)
      .set(bearer(other.accessToken))
      .expect(404);
  });

  it('keeps a short finding title with the report', async () => {
    const { owner, caseId } = await assignedCase();
    await visitStarted(caseId, owner);
    const report = (await submitted(caseId, "Business address didn't match")).body.data;
    expect(report).toMatchObject({ finding: 'passed', findingTitle: "Business address didn't match" });

    const rows = (await h.http.get('/api/v1/admin/verification/cases').set(asAdmin()).expect(200)).body.data;
    expect(rows.find((row: { id: string }) => row.id === caseId)).toMatchObject({
      findingTitle: "Business address didn't match",
    });
  });

  it('gives rework a due date and hands the case back to admin when it runs out', async () => {
    const { owner, caseId } = await assignedCase();
    await visitStarted(caseId, owner);
    await submitted(caseId);

    const rework = (
      await h.http
        .post(`/api/v1/admin/verification/cases/${caseId}/rework`)
        .set(asAdmin())
        .send({ body: 'Add a photo of the CAC certificate.' })
        .expect(200)
    ).body.data;
    expect(new Date(rework.dueAt).getTime()).toBe(h.clock.now().getTime() + 3 * DAY_MS);
    expect((await officerCase(caseId)).dueAt).toBe(rework.dueAt);

    // Sent back in time, the due date clears.
    await addEvidence(h, officer, caseId, 'CAC certificate');
    const back = await h.http
      .post(`/api/v1/officer/cases/${caseId}/submit`)
      .set(asOfficer())
      .send({ finding: 'passed', confirm: true })
      .expect(200);
    expect(back.body.data).toMatchObject({ status: 'evidence_submitted', dueAt: null });

    // A second rework with one day, left to run out.
    const short = (
      await h.http
        .post(`/api/v1/admin/verification/cases/${caseId}/rework`)
        .set(asAdmin())
        .send({ body: 'One more photo of the signboard.', days: 1 })
        .expect(200)
    ).body.data;
    expect(new Date(short.dueAt).getTime()).toBe(h.clock.now().getTime() + DAY_MS);
    await h.container.sweep();
    expect((await officerCase(caseId)).status).toBe('rework');

    await h.container.db.prisma.verificationCase.update({
      where: { id: caseId },
      data: { dueAt: new Date(h.clock.now().getTime() - 1000) },
    });
    await h.container.sweep();
    const paused = (await h.http.get(`/api/v1/admin/verification/cases/${caseId}`).set(asAdmin()).expect(200))
      .body.data;
    expect(paused).toMatchObject({ status: 'paused', dueAt: null });
    expect(paused.history.at(-1)).toMatchObject({ kind: 'rework_expired' });
    const notices = (await h.http.get('/api/v1/notifications').set(asOfficer()).expect(200)).body.data;
    expect(notices[0]).toMatchObject({ type: 'case_rework_expired' });
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/rework`)
      .set(asAdmin())
      .send({ body: 'Too late now.', days: 15 })
      .expect(422);
  });

  it('suspends the account when admin finds something serious', async () => {
    const { owner, caseId } = await assignedCase();
    await visitStarted(caseId, owner);
    await submitted(caseId, 'Business does not exist at the address');

    const decide = (body: Record<string, unknown>) =>
      h.http.post(`/api/v1/admin/verification/cases/${caseId}/decision`).set(asAdmin()).send(body);
    expect((await decide({ decision: 'suspended' }).expect(422)).body.code).toBe('reason_required');
    const decided = (
      await decide({
        decision: 'suspended',
        reason: 'The office does not exist; documents were fake.',
      }).expect(200)
    ).body.data;
    expect(decided).toMatchObject({ status: 'suspended', outcome: { decision: 'suspended' } });

    const login = await h.http.post('/api/v1/auth/login').send({ email: owner.email, password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('account_suspended');
    const business = await h.container.db.prisma.business.findFirst({ where: { ownerId: owner.userId } });
    expect(business?.verifiedAt).toBeNull();

    const history = (await h.http.get('/api/v1/officer/cases?group=history').set(asOfficer()).expect(200))
      .body.data;
    expect(history.map((row: { id: string }) => row.id)).toEqual([caseId]);
    const board = (await h.http.get('/api/v1/officer/dashboard').set(asOfficer()).expect(200)).body.data;
    expect(board.counts.decided).toBe(1);
  });
});
