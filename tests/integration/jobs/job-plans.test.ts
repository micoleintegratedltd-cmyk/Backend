import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, jobUrl, openJob, paidJob, viewJob, visitedJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('getting ready for the work: materials and the start date', () => {
  let h: Harness;
  let admin: SignedInUser;
  let artisan: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    artisan = (
      await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: 'Tunde Bakare', point: NEAR[0], phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  const put = (user: SignedInUser, jobId: string, path: string, body: object) =>
    h.http.put(jobUrl(jobId, path)).set(bearer(user.accessToken)).send(body);
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body.data as {
      type: string;
      title: string;
      body: string;
    }[];

  it('lets the customer say they will buy the materials themselves', async () => {
    const customer = await readyCustomer(h);
    const { job } = await openJob(h, customer, artisan);
    // Nothing to plan before there is a quote.
    expect((await put(customer, job.id, '/materials-plan', { plan: 'myself' })).body.code).toBe(
      'job_wrong_stage',
    );

    const { jobId } = await paidJob(h, customer, artisan);
    expect((await viewJob(h, customer, jobId)).plan).toEqual({ materials: null, startsAt: null });
    expect((await put(customer, jobId, '/materials-plan', { plan: 'somewhere' })).status).toBe(422);
    expect((await put(artisan, jobId, '/materials-plan', { plan: 'myself' })).status).toBe(403);

    const set = (await put(customer, jobId, '/materials-plan', { plan: 'myself' }).expect(200)).body.data;
    expect(set.plan.materials).toBe('myself');
    expect(set.timeline.at(-1)).toMatchObject({ type: 'materials_plan_set', data: { plan: 'myself' } });
    expect((await viewJob(h, artisan, jobId)).plan.materials).toBe('myself');
    expect((await notices(artisan))[0]).toMatchObject({
      type: 'materials_plan_set',
      title: 'Materials update',
    });

    // Saying the same thing again doesn't log or notify twice.
    await put(customer, jobId, '/materials-plan', { plan: 'myself' }).expect(200);
    const logged = (await viewJob(h, customer, jobId)).timeline.filter(
      (item: { type: string }) => item.type === 'materials_plan_set',
    );
    expect(logged).toHaveLength(1);

    await put(customer, jobId, '/materials-plan', { plan: 'shop' }).expect(200);
    expect((await viewJob(h, customer, jobId)).plan.materials).toBe('shop');
  });

  it('lets the provider set and move the start date after the visit', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await paidJob(h, customer, artisan);
    const startsAt = new Date(h.clock.now().getTime() + 3 * DAY_MS);
    // Not before the site visit.
    expect((await put(artisan, jobId, '/start', { startsAt })).body.code).toBe('job_wrong_stage');

    const visited = await visitedJob(h, customer, artisan);
    expect((await viewJob(h, artisan, visited.jobId)).actions).toContain('plan_start');
    expect((await put(customer, visited.jobId, '/start', { startsAt })).status).toBe(403);
    const past = new Date(h.clock.now().getTime() - DAY_MS);
    expect((await put(artisan, visited.jobId, '/start', { startsAt: past })).body.code).toBe('start_in_past');

    const planned = (await put(artisan, visited.jobId, '/start', { startsAt }).expect(200)).body.data;
    expect(planned.plan.startsAt).toBe(startsAt.toISOString());
    expect((await notices(customer))[0]).toMatchObject({
      type: 'start_planned',
      title: 'Work start date set',
    });

    await act(h, artisan, visited.jobId, '/quotes/keep').expect(200);
    const later = new Date(startsAt.getTime() + DAY_MS);
    await put(artisan, visited.jobId, '/start', { startsAt: later }).expect(200);
    expect((await viewJob(h, customer, visited.jobId)).plan.startsAt).toBe(later.toISOString());
    expect((await notices(customer))[0]).toMatchObject({ type: 'start_moved' });
  });
});
