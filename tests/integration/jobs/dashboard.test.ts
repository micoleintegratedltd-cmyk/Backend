import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, completedJob, openJob, paidJob, quoteBody, visitedJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, postProject, readyCustomer } from '../../helpers/marketplace.js';

describe('dashboards and list tabs', () => {
  let h: Harness;
  let artisan: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    const admin = await signInAdmin(h);
    artisan = (
      await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: 'Tunde Bakare', point: NEAR[0], phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  const dashboard = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/jobs/dashboard').set(bearer(user.accessToken)).expect(200)).body
      .data as Record<string, unknown> & {
      needsAction: { id: string; nextStep: string }[];
      upcomingVisits: { id: string }[];
    };

  it('shows each side what needs doing next, upcoming visits and the money', async () => {
    const customer = await readyCustomer(h);

    // A finished, paid job for this month's earnings and reputation.
    await completedJob(h, customer, artisan);
    // A quote waiting for the customer.
    const { job: quoted } = await openJob(h, customer, artisan);
    await act(h, artisan, quoted.id, '/quotes', quoteBody(h)).expect(201);
    // A paid job where the artisan suggested a visit time.
    const paid = await paidJob(h, customer, artisan);
    const startsAt = new Date(h.clock.now().getTime() + 48 * 3600 * 1000);
    await act(h, artisan, paid.jobId, '/visits', {
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3600 * 1000),
    }).expect(201);
    // A job the artisan has just opened and still has to quote.
    const { job: fresh } = await openJob(h, customer, artisan);
    // A request still waiting for the artisan.
    await postProject(h, customer, { providerId: artisan.userId, title: 'Unblock the shower drain' });

    const mine = await dashboard(customer);
    expect(mine.activeJobs).toBe(3);
    expect(mine.escrowHeldKobo).toBe(3_000_000);
    expect(mine.needsAction.map((item) => [item.id, item.nextStep])).toEqual(
      expect.arrayContaining([
        [quoted.id, 'review_quote'],
        [paid.jobId, 'answer_visit_time'],
      ]),
    );
    expect(mine.needsAction).toHaveLength(2);

    const theirs = await dashboard(artisan);
    expect(theirs).toMatchObject({
      pendingRequests: 1,
      earnings: { thisMonthKobo: 3_000_000 },
      reputation: { completedJobs: 1 },
    });
    expect(theirs.needsAction.map((item) => [item.id, item.nextStep])).toEqual([[fresh.id, 'send_quote']]);

    // Once a visit is booked it shows as upcoming, and the artisan's next step is to check in.
    const other = await readyCustomer(h);
    const visited = await visitedJob(h, other, artisan);
    const booked = await paidJob(h, other, artisan);
    const later = new Date(h.clock.now().getTime() + 72 * 3600 * 1000);
    const proposal = await act(h, other, booked.jobId, '/visits', {
      startsAt: later,
      endsAt: new Date(later.getTime() + 3600 * 1000),
    }).expect(201);
    await act(h, artisan, booked.jobId, `/visits/${proposal.body.data.visit.proposals[0].id}/accept`).expect(
      200,
    );
    const after = await dashboard(artisan);
    expect(after.upcomingVisits.map((item) => item.id)).toContain(booked.jobId);
    expect(after.needsAction.map((item) => [item.id, item.nextStep])).toEqual(
      expect.arrayContaining([
        [booked.jobId, 'check_in'],
        [visited.jobId, 'send_revised_quote'],
      ]),
    );
  });

  it('filters My projects by tab', async () => {
    const customer = await readyCustomer(h);
    await completedJob(h, customer, artisan);
    await postProject(h, customer, { providerId: artisan.userId, title: 'Fix the gate hinge' });
    const cancelled = (
      await postProject(h, customer, { providerId: artisan.userId, title: 'Paint the fence' })
    ).body.data;
    await h.http
      .post(`/api/v1/projects/${cancelled.id}/cancel`)
      .set(bearer(customer.accessToken))
      .expect(200);

    const tab = async (name: string) =>
      (
        await h.http.get(`/api/v1/projects?tab=${name}`).set(bearer(customer.accessToken)).expect(200)
      ).body.data.map((project: { title: string }) => project.title) as string[];
    expect(await tab('active')).toEqual(['Fix the gate hinge']);
    expect(await tab('completed')).toEqual(['Fix leaking kitchen sink']);
    expect(await tab('cancelled')).toEqual(['Paint the fence']);
    expect(await tab('all')).toHaveLength(3);
    await h.http.get('/api/v1/projects?tab=drafts').set(bearer(customer.accessToken)).expect(422);
  });
});
