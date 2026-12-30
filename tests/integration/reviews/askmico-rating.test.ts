import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { completedJob, workingJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('rating AskMico after a job', () => {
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

  const rate = (user: SignedInUser, body: object) =>
    h.http.post('/api/v1/reviews/askmico').set(bearer(user.accessToken)).send(body);

  it('takes one rating from each side of a completed job and shows admin the average', async () => {
    const customer = await readyCustomer(h);
    const working = await workingJob(h, customer, artisan);
    expect((await rate(customer, { jobId: working.jobId, stars: 5 })).body.code).toBe('job_not_completed');

    const other = await readyCustomer(h, 'Ngozi Okafor');
    const { jobId } = await completedJob(h, other, artisan);
    expect((await rate(other, { jobId, stars: 6 })).status).toBe(422);
    expect((await rate(customer, { jobId, stars: 4 })).status).toBe(404);

    const mine = (await rate(other, { jobId, stars: 5, comment: 'Escrow made me feel safe.' }).expect(201))
      .body.data;
    expect(mine).toMatchObject({ party: 'customer', stars: 5, comment: 'Escrow made me feel safe.' });
    expect((await rate(other, { jobId, stars: 1 })).body.code).toBe('already_rated');
    await rate(artisan, { jobId, stars: 4 }).expect(201);

    const read = await h.http
      .get(`/api/v1/reviews/askmico/jobs/${jobId}`)
      .set(bearer(artisan.accessToken))
      .expect(200);
    expect(read.body.data).toMatchObject({ party: 'provider', stars: 4, comment: null });

    const forAdmin = await h.http
      .get('/api/v1/admin/reviews/askmico')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(forAdmin.body.data.summary).toEqual({ average: 4.5, count: 2 });
    expect(forAdmin.body.data.ratings.map((r: { stars: number }) => r.stars)).toEqual([4, 5]);
    expect((await h.http.get('/api/v1/admin/reviews/askmico').set(bearer(other.accessToken))).status).toBe(
      403,
    );
  });
});
