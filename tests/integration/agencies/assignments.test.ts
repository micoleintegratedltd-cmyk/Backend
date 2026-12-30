import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { activeStaff } from '../../helpers/agencies.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, refreshSession, type SignedInUser } from '../../helpers/identity.js';
import { act, openJob, paidJob } from '../../helpers/jobs.js';
import { readyCustomer } from '../../helpers/marketplace.js';

const HOUR_SECONDS = 60 * 60;

describe('agency assignments and the staff app', () => {
  let h: Harness;
  let owner: SignedInUser;
  let customer: SignedInUser;
  let plumbing: string;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    const agency = await liveBusiness(h, { role: 'agency', name: 'PrimeCare Facility Agency' });
    owner = agency.owner;
    plumbing = agency.category.id;
    customer = await readyCustomer(h);
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const team = (jobId: string, body: object) =>
    h.http.post(`/api/v1/agency/jobs/${jobId}/team`).set(as(owner)).send(body);
  const staffApp = (user: SignedInUser, jobId: string, path = '') => `/api/v1/agency/me/jobs/${jobId}${path}`;
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(as(user)).expect(200)).body.data as { type: string }[];

  // Uploads a photo for the job through the staff app.
  const staffPhoto = async (member: SignedInUser, jobId: string) => {
    const ticket = await h.http
      .post(staffApp(member, jobId, '/files/upload'))
      .set(as(member))
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
    return ticket.body.data.key as string;
  };

  it('staffs a paid job, replaces someone who declines, and has the agency approve the work before the customer confirms', async () => {
    const halima = await activeStaff(h, owner, 'worker', 'Halima Bello', [plumbing]);
    const ngozi = await activeStaff(h, owner, 'worker', 'Ngozi Obi', [plumbing]);
    const emeka = await activeStaff(h, owner, 'worker', 'Emeka Nwosu', [plumbing]);
    await activeStaff(h, owner, 'accountant', 'Ada Okafor');
    await activeStaff(h, owner, 'worker', 'Musa Danjuma');
    const { jobId } = await paidJob(h, customer, owner);

    const suitable = (
      await h.http.get(`/api/v1/agency/jobs/${jobId}/suitable-staff`).set(as(owner)).expect(200)
    ).body.data as { fullName: string; suitable: boolean; reason: string | null }[];
    expect(
      suitable
        .filter((s) => s.suitable)
        .map((s) => s.fullName)
        .sort(),
    ).toEqual(['Emeka Nwosu', 'Halima Bello', 'Ngozi Obi']);
    expect(suitable.find((s) => s.fullName === 'Musa Danjuma')?.reason).toContain('skills');
    expect(suitable.find((s) => s.fullName === 'Ada Okafor')?.reason).toContain('does not work on jobs');

    // Two leads, or none, is refused.
    expect(
      (
        await team(jobId, {
          team: [
            { staffId: halima.staffId, lead: true },
            { staffId: ngozi.staffId, lead: true },
          ],
        }).expect(422)
      ).body.code,
    ).toBe('one_lead');
    await team(jobId, {
      team: [
        { staffId: halima.staffId, lead: true },
        { staffId: ngozi.staffId, lead: false },
      ],
    }).expect(201);
    expect((await notices(halima.member))[0]).toMatchObject({ type: 'job_assigned' });

    // The customer sees first names only.
    const customerView = (await h.http.get(`/api/v1/jobs/${jobId}`).set(as(customer)).expect(200)).body.data;
    expect(customerView.team).toEqual([
      { firstName: 'Halima', lead: true },
      { firstName: 'Ngozi', lead: false },
    ]);

    await h.http
      .post(staffApp(ngozi.member, jobId, '/decline'))
      .set(as(ngozi.member))
      .send({ reason: 'Clashing job in Lekki' })
      .expect(200);
    expect((await notices(owner))[0]).toMatchObject({ type: 'assignment_declined' });
    await h.http.get(staffApp(ngozi.member, jobId)).set(as(ngozi.member)).expect(403);
    await team(jobId, { team: [{ staffId: emeka.staffId, lead: false }] }).expect(201);
    expect((await h.http.get(`/api/v1/jobs/${jobId}`).set(as(customer)).expect(200)).body.data.team).toEqual([
      { firstName: 'Halima', lead: true },
      { firstName: 'Emeka', lead: false },
    ]);

    // Nothing can be done before acknowledging.
    expect(
      (
        await h.http
          .post(staffApp(halima.member, jobId, '/check-in'))
          .set(as(halima.member))
          .expect(409)
      ).body.code,
    ).toBe('assignment_status');
    await h.http
      .post(staffApp(halima.member, jobId, '/acknowledge'))
      .set(as(halima.member))
      .expect(200);

    // The owner books the visit; Halima checks in on site and sees no money and no phone numbers.
    const startsAt = new Date(h.clock.now().getTime() + 24 * HOUR_SECONDS * 1000);
    const proposed = (
      await act(h, customer, jobId, '/visits', {
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * HOUR_SECONDS * 1000),
      }).expect(201)
    ).body.data;
    await act(h, owner, jobId, `/visits/${proposed.visit.proposals[0].id}/accept`).expect(200);
    const onSite = (
      await h.http
        .post(staffApp(halima.member, jobId, '/check-in'))
        .set(as(halima.member))
        .expect(200)
    ).body.data;
    expect(onSite).toMatchObject({ status: 'visited', customer: { firstName: 'Amaka' } });
    expect(JSON.stringify(onSite)).not.toMatch(/Kobo|escrow|phone/i);

    await act(h, owner, jobId, '/quotes/keep').expect(200);
    await h.http
      .put(staffApp(halima.member, jobId, '/tasks'))
      .set(as(halima.member))
      .send({ tasks: [{ title: 'Replace the trap' }, { title: 'Test for leaks' }] })
      .expect(200);
    const started = (
      await h.http
        .post(staffApp(halima.member, jobId, '/start'))
        .set(as(halima.member))
        .expect(200)
    ).body.data;
    expect(started.status).toBe('in_progress');

    // Marking done with a task still open is refused.
    const early = await h.http
      .post(staffApp(halima.member, jobId, '/complete'))
      .set(as(halima.member))
      .send({ photos: [await staffPhoto(halima.member, jobId)] })
      .expect(422);
    expect(early.body.code).toBe('tasks_unfinished');
    for (const task of started.tasks as { id: string }[]) {
      await h.http
        .patch(staffApp(halima.member, jobId, `/tasks/${task.id}`))
        .set(as(halima.member))
        .send({ done: true })
        .expect(200);
    }
    await h.http
      .post(staffApp(halima.member, jobId, '/updates'))
      .set(as(halima.member))
      .send({ note: 'Trap replaced, testing now.', photos: [await staffPhoto(halima.member, jobId)] })
      .expect(201);
    await h.http
      .post(staffApp(halima.member, jobId, '/problems'))
      .set(as(halima.member))
      .send({ body: 'The wall behind the sink is damp.' })
      .expect(201);
    expect((await notices(owner))[0]).toMatchObject({ type: 'staff_problem' });

    await h.http
      .post(staffApp(halima.member, jobId, '/complete'))
      .set(as(halima.member))
      .send({ note: 'All done and dry.', photos: [await staffPhoto(halima.member, jobId)] })
      .expect(201);
    expect((await notices(owner))[0]).toMatchObject({ type: 'work_submitted' });
    // The customer isn't asked yet.
    expect((await h.http.get(`/api/v1/jobs/${jobId}`).set(as(customer)).expect(200)).body.data.status).toBe(
      'in_progress',
    );

    await h.http
      .post(`/api/v1/agency/jobs/${jobId}/work/return`)
      .set(as(owner))
      .send({ note: 'Take a photo of the dry wall too.' })
      .expect(200);
    expect((await notices(halima.member))[0]).toMatchObject({ type: 'work_returned' });
    // The staff app shows why the work came back.
    const returned = (
      await h.http
        .get(staffApp(halima.member, jobId, ''))
        .set(as(halima.member))
        .expect(200)
    ).body.data;
    expect(returned.work).toHaveLength(1);
    expect(returned.work[0]).toMatchObject({
      status: 'returned',
      reviewNote: 'Take a photo of the dry wall too.',
    });
    await h.http
      .post(staffApp(halima.member, jobId, '/complete'))
      .set(as(halima.member))
      .send({ note: 'Wall photo added.', photos: [await staffPhoto(halima.member, jobId)] })
      .expect(201);

    const overview = (await h.http.get(`/api/v1/agency/jobs/${jobId}`).set(as(owner)).expect(200)).body.data;
    expect(overview.work.map((w: { status: string }) => w.status)).toEqual(['pending', 'returned']);
    expect(overview.work[0].photos).toHaveLength(1);
    expect(overview.problems).toHaveLength(1);
    expect(overview.team.map((a: { status: string }) => a.status)).toEqual([
      'acknowledged',
      'declined',
      'notified',
    ]);

    await h.http.post(`/api/v1/agency/jobs/${jobId}/work/approve`).set(as(owner)).send({}).expect(200);
    expect((await notices(halima.member))[0]).toMatchObject({ type: 'work_approved' });
    expect((await h.http.get(`/api/v1/jobs/${jobId}`).set(as(customer)).expect(200)).body.data.status).toBe(
      'awaiting_confirmation',
    );
    await act(h, customer, jobId, '/confirm').expect(200);
    const earnings = await h.http.get('/api/v1/banking/earnings').set(as(owner)).expect(200);
    expect(earnings.body.data.earnedKobo).toBe(3_000_000);
  });

  it('expires assignments nobody answers in 2 hours', async () => {
    const halima = await activeStaff(h, owner, 'worker', 'Halima Bello', [plumbing]);
    const { jobId } = await paidJob(h, customer, owner);
    await team(jobId, { team: [{ staffId: halima.staffId, lead: true }] }).expect(201);

    h.clock.advance(3 * HOUR_SECONDS);
    await h.container.sweep();
    for (const user of [owner, halima.member, customer]) await refreshSession(h, user);
    expect((await notices(owner))[0]).toMatchObject({ type: 'assignment_expired' });
    await h.http
      .post(staffApp(halima.member, jobId, '/acknowledge'))
      .set(as(halima.member))
      .expect(403);
    expect((await h.http.get(`/api/v1/jobs/${jobId}`).set(as(customer)).expect(200)).body.data.team).toEqual(
      [],
    );
  });

  it('keeps assignments to the agency, its paid jobs and the right people', async () => {
    const halima = await activeStaff(h, owner, 'worker', 'Halima Bello', [plumbing]);
    const { member: admin } = await activeStaff(h, owner, 'admin', 'Kunle Ajayi');

    // Unpaid jobs can't be staffed.
    const { job } = await openJob(h, customer, owner);
    expect(
      (await team(job.id, { team: [{ staffId: halima.staffId, lead: true }] }).expect(409)).body.code,
    ).toBe('job_not_staffable');

    const { jobId } = await paidJob(h, customer, owner);
    // Workers can't assign; admins can, and can supervise without the skill.
    await h.http
      .post(`/api/v1/agency/jobs/${jobId}/team`)
      .set(as(halima.member))
      .send({ team: [{ staffId: halima.staffId, lead: true }] })
      .expect(403);
    const adminRow = await h.http.get(`/api/v1/agency/staff`).set(as(owner)).expect(200);
    const adminId = (adminRow.body.data as { id: string; fullName: string }[]).find(
      (s) => s.fullName === 'Kunle Ajayi',
    )!.id;
    await h.http
      .post(`/api/v1/agency/jobs/${jobId}/team`)
      .set(as(admin))
      .send({ team: [{ staffId: adminId, lead: true }] })
      .expect(201);

    // Another agency can't touch this job, and staff not on it can't see it.
    const rival = await liveBusiness(h, { role: 'agency', fullName: 'Kemi Bello', name: 'Rival Agency' });
    await h.http.get(`/api/v1/agency/jobs/${jobId}`).set(as(rival.owner)).expect(403);
    await h.http.get(staffApp(halima.member, jobId)).set(as(halima.member)).expect(403);
    await h.http.get(`/api/v1/agency/me/jobs/${jobId}`).set(as(customer)).expect(403);
  });
});
