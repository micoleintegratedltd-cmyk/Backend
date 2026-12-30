import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activeStaff } from '../../helpers/agencies.js';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signInAdmin, signInAdminWith, type SignedInUser } from '../../helpers/identity.js';
import { finishedJob, paidJob, workingJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('admin tools on disputes and extra-money reports', () => {
  let h: Harness;
  let admin: SignedInUser;
  let colleague: SignedInUser;
  let artisan: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    colleague = await signInAdmin(h);
    artisan = (
      await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: 'Tunde Bakare', point: NEAR[0]!, phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  const asAdmin = (method: 'get' | 'post' | 'put', path: string) =>
    h.http[method](`/api/v1/admin/disputes${path}`).set(bearer(admin.accessToken));
  const asUser = (user: SignedInUser, method: 'get' | 'post', path: string) =>
    h.http[method](`/api/v1/disputes${path}`).set(bearer(user.accessToken));
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body.data as {
      type: string;
      body: string;
    }[];
  const ids = async (query: string) =>
    ((await asAdmin('get', `?${query}`).expect(200)).body.data as { id: string }[]).map((row) => row.id);
  const login = (email: string) => h.http.post('/api/v1/auth/login').send({ email, password: PASSWORD });

  async function openDispute(customer: SignedInUser) {
    const { jobId } = await finishedJob(h, customer, artisan);
    const opened = await asUser(customer, 'post', '')
      .send({ jobId, reason: 'poor_quality', description: 'The sink still leaks every time the tap runs.' })
      .expect(201);
    return { jobId, caseId: opened.body.data.id as string };
  }

  async function report(customer: SignedInUser, provider: SignedInUser, working = true) {
    const { jobId } = working
      ? await workingJob(h, customer, provider)
      : await paidJob(h, customer, provider);
    const sent = await asUser(customer, 'post', '/reports')
      .send({
        jobId,
        askedBy: 'The technician',
        amountKobo: 1_000_000,
        askedVia: 'whatsapp',
        details: 'He asked for ₦10,000 cash on WhatsApp before he would continue.',
      })
      .expect(201);
    return { jobId, caseId: sent.body.data.id as string };
  }

  it('shows the customer and admin the same dispute, gives it an owner, and filters the queue by owner', async () => {
    const customer = await readyCustomer(h);
    const { caseId } = await openDispute(customer);
    const theirs = (await asUser(customer, 'get', '').expect(200)).body.data as {
      id: string;
      reference: string;
    }[];
    const row = (await asAdmin('get', '').expect(200)).body.data.find(
      (item: { id: string }) => item.id === caseId,
    );
    expect(row).toMatchObject({
      reference: theirs.find((item) => item.id === caseId)!.reference,
      ownerId: null,
    });

    const finance = await signInAdminWith(h, ['finance']);
    for (const ownerId of [customer.userId, finance.userId]) {
      const refused = await asAdmin('put', `/${caseId}/owner`).send({ ownerId });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('not_admin');
    }

    const owned = await asAdmin('put', `/${caseId}/owner`).send({ ownerId: colleague.userId }).expect(200);
    expect(owned.body.data.owner).toEqual({ id: colleague.userId, name: expect.any(String) });
    expect(await ids(`owner=${colleague.userId}`)).toEqual([caseId]);
    expect(await ids('owner=none')).not.toContain(caseId);
    expect((await notices(colleague)).map((notice) => notice.type)).toContain('case_assigned');
    // The customer doesn't see who at AskMico owns it.
    const view = (await asUser(customer, 'get', `/${caseId}`).expect(200)).body.data;
    expect(view.timeline.map((item: { type: string }) => item.type)).not.toContain('owner_assigned');
    expect(view).not.toHaveProperty('owner');

    await asAdmin('put', `/${caseId}/owner`).send({ ownerId: admin.userId }).expect(200);
    expect(await ids('owner=me')).toEqual([caseId]);
    await asAdmin('put', `/${caseId}/owner`).send({ ownerId: null }).expect(200);
    expect(await ids('owner=none')).toContain(caseId);
  });

  it('asks one side for evidence by a date, and their next update answers it', async () => {
    const customer = await readyCustomer(h);
    const { caseId } = await openDispute(customer);
    const asked = await asAdmin('post', `/${caseId}/evidence-requests`)
      .send({ from: 'provider', note: 'Send a photo of the sink after your repair.', days: 3 })
      .expect(201);
    expect(asked.body.data.evidenceRequests).toMatchObject([
      { from: 'provider', note: 'Send a photo of the sink after your repair.', answeredAt: null },
    ]);
    const dueAt = new Date(asked.body.data.evidenceRequests[0].dueAt).getTime();
    expect(dueAt - h.clock.now().getTime()).toBe(3 * 24 * 60 * 60 * 1000);
    expect(await notices(artisan)).toContainEqual(
      expect.objectContaining({
        type: 'evidence_requested',
        body: expect.stringContaining('Send a photo of the sink after your repair.'),
      }),
    );

    // Only the side asked sees the request.
    expect((await asUser(customer, 'get', `/${caseId}`).expect(200)).body.data.evidenceRequests).toEqual([]);
    expect((await asUser(artisan, 'get', `/${caseId}`).expect(200)).body.data.evidenceRequests).toHaveLength(
      1,
    );

    await asUser(artisan, 'post', `/${caseId}/respond`)
      .send({ response: 'The leak is from a new crack in the pipe.' })
      .expect(200);
    const answered = (await asAdmin('get', `/${caseId}`).expect(200)).body.data.evidenceRequests[0];
    expect(answered.answeredAt).not.toBeNull();
  });

  it('works an extra-money report: contact, warn, pause the job, suspend, then decide with the action', async () => {
    const customer = await readyCustomer(h);
    const { artisan: plumber } = await verifiedArtisan(
      h,
      { categorySlug: 'plumbing', fullName: 'Kunle Pipes', point: NEAR[1]!, phone: nextPhone() },
      admin,
    );
    const { jobId, caseId } = await report(customer, plumber);

    // The provider never sees a report, so they can't be asked for evidence on it.
    const wrong = await asAdmin('post', `/${caseId}/evidence-requests`).send({
      from: 'provider',
      note: 'Your side please.',
    });
    expect(wrong.body.code).toBe('wrong_party');

    const contacted = await asAdmin('post', `/${caseId}/contact`)
      .send({
        note: 'Called him, he denies it.',
        message: 'Please call AskMico support about this job today.',
      })
      .expect(200);
    expect(contacted.body.data.status).toBe('provider_contacted');
    expect(await notices(plumber)).toContainEqual(
      expect.objectContaining({
        type: 'askmico_message',
        body: 'Please call AskMico support about this job today.',
      }),
    );
    const customerView = (await asUser(customer, 'get', `/${caseId}`).expect(200)).body.data;
    expect(customerView.status).toBe('provider_contacted');
    expect(customerView.timeline.map((item: { type: string }) => item.type)).not.toContain(
      'provider_contacted',
    );

    await asAdmin('post', `/${caseId}/actions`)
      .send({ action: 'warn', reason: 'Asking customers for cash breaks the AskMico rules.' })
      .expect(200);
    expect((await notices(plumber)).map((notice) => notice.type)).toContain('askmico_warning');

    const paused = await asAdmin('post', `/${caseId}/actions`)
      .send({ action: 'pause_job', reason: 'Holding the money while we look into it.' })
      .expect(200);
    expect(paused.body.data.job).toEqual({ status: 'in_progress', paused: true });
    expect(await h.container.payments.api.escrowBalance(jobId)).toBe(3_000_000);

    await asAdmin('post', `/${caseId}/actions`)
      .send({ action: 'suspend', reason: 'Second report of asking for cash.' })
      .expect(200);
    const blocked = await login(plumber.email).expect(403);
    expect(blocked.body.detail).toContain('suspended until');
    const user = await h.container.db.prisma.user.findUniqueOrThrow({ where: { id: plumber.userId } });
    expect(user.suspendedUntil!.getTime() - h.clock.now().getTime()).toBe(7 * 24 * 60 * 60 * 1000);

    // Deciding with an action already taken records it without suspending again.
    const decided = await asAdmin('post', `/${caseId}/decide`)
      .send({ outcome: 'upheld', action: 'suspend', note: 'He asked for cash twice.' })
      .expect(200);
    expect(decided.body.data.decision).toMatchObject({ outcome: 'upheld', action: 'suspend', signed: true });
    const activity = (
      await h.http
        .get(`/api/v1/admin/users/${plumber.userId}/activity`)
        .set(bearer(admin.accessToken))
        .expect(200)
    ).body.data as { kind: string; action?: string }[];
    const actions = activity.filter((item) => item.kind === 'admin_action').map((item) => item.action);
    expect(actions.filter((action) => action === 'users.suspended')).toHaveLength(1);
    expect(actions).toContain('users.warned');
    expect(decided.body.data.timeline.map((item: { type: string }) => item.type)).toEqual(
      expect.arrayContaining(['provider_contacted', 'warned', 'job_paused', 'suspended', 'decided']),
    );

    // Disputes don't take an action.
    const second = await readyCustomer(h);
    const { caseId: disputeId } = await openDispute(second);
    await asUser(artisan, 'post', `/${disputeId}/respond`)
      .send({ response: 'The work was done as agreed.' })
      .expect(200);
    const noAction = await asAdmin('post', `/${disputeId}/decide`).send({
      outcome: 'release',
      action: 'warn',
      note: 'Checked both sides.',
    });
    expect(noAction.body.code).toBe('reports_only');
    expect(
      (await asAdmin('post', `/${disputeId}/actions`).send({ action: 'warn', reason: 'Not on a dispute.' }))
        .body.code,
    ).toBe('reports_only');
  });

  it('pauses the job when the decision says so, if it was not paused already', async () => {
    const customer = await readyCustomer(h);
    const { artisan: plumber } = await verifiedArtisan(
      h,
      { categorySlug: 'plumbing', fullName: 'Sola Taps', point: NEAR[2]!, phone: nextPhone() },
      admin,
    );
    const { caseId } = await report(customer, plumber);
    const decided = await asAdmin('post', `/${caseId}/decide`)
      .send({ outcome: 'upheld', action: 'pause_job', note: 'Holding the money until the work is checked.' })
      .expect(200);
    expect(decided.body.data).toMatchObject({ decision: { action: 'pause_job' }, job: { paused: true } });
  });

  it('names the agency staff member a report is about and suspends them, not the agency', async () => {
    const { owner } = await liveBusiness(h, { role: 'agency', name: 'PrimeCare Facility Agency' });
    const { member, staffId } = await activeStaff(h, owner, 'worker', 'Emeka Nwosu');
    const customer = await readyCustomer(h);
    const { caseId } = await report(customer, owner, false);

    const noStaff = await asAdmin('post', `/${caseId}/actions`).send({
      action: 'suspend',
      reason: 'Asked the customer for cash.',
      target: 'staff_member',
    });
    expect(noStaff.body.code).toBe('no_staff_member');
    const stranger = await asAdmin('put', `/${caseId}/staff-member`).send({
      staffMemberId: '00000000-0000-4000-8000-000000000000',
    });
    expect(stranger.body.code).toBe('not_agency_staff');

    const named = await asAdmin('put', `/${caseId}/staff-member`)
      .send({ staffMemberId: staffId })
      .expect(200);
    expect(named.body.data.staffMember).toEqual({ id: staffId, name: 'Emeka Nwosu', hasAccount: true });
    await asAdmin('post', `/${caseId}/actions`)
      .send({ action: 'suspend', reason: 'Asked the customer for cash.', target: 'staff_member', days: 3 })
      .expect(200);
    await login(member.email).expect(403);
    await login(owner.email).expect(200);
  });
});
