import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { completedJob, finishedJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('reviews', () => {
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

  const review = (user: SignedInUser, body: Record<string, unknown>) =>
    h.http.post('/api/v1/reviews').set(bearer(user.accessToken)).send(body);

  const customerReview = (jobId: string, overall: number, extra: Record<string, unknown> = {}) => ({
    jobId,
    overall,
    aspects: { quality: overall, punctuality: 4, communication: 5, value: overall },
    tags: ['on_time', 'quality_work'],
    text: 'Fixed the leak quickly and cleaned up after.',
    ...extra,
  });

  const profile = async () =>
    (await h.http.get(`/api/v1/discovery/providers/${artisan.userId}`).expect(200)).body.data as Record<
      string,
      unknown
    >;

  it("updates the artisan's rating, review count and completed jobs in search", async () => {
    expect(await profile()).toMatchObject({ rating: 0, reviewCount: 0, completedJobs: 0 });

    const first = await readyCustomer(h, 'Folake Adeyemi');
    const one = await completedJob(h, first, artisan);
    expect(await profile()).toMatchObject({ completedJobs: 1 });

    const ticket = await h.http
      .post('/api/v1/reviews/uploads')
      .set(bearer(first.accessToken))
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
    const posted = await review(
      first,
      customerReview(one.jobId, 5, { photos: [ticket.body.data.key] }),
    ).expect(201);
    expect(posted.body.data).toMatchObject({
      direction: 'customer_to_provider',
      author: { name: 'Folake A****' },
      overall: 5,
      photos: [expect.any(String)],
    });

    const second = await readyCustomer(h);
    const two = await completedJob(h, second, artisan);
    await review(second, customerReview(two.jobId, 4, { tags: ['on_time'] })).expect(201);

    expect(await profile()).toMatchObject({ rating: 4.5, reviewCount: 2, completedJobs: 2 });
    const page = await h.http.get(`/api/v1/reviews/providers/${artisan.userId}`).expect(200);
    expect(page.body.data.summary).toMatchObject({
      rating: 4.5,
      reviewCount: 2,
      aspects: { quality: 4.5, punctuality: 4, communication: 5, value: 4.5 },
      tags: [
        { tag: 'on_time', count: 2 },
        { tag: 'quality_work', count: 1 },
      ],
    });
    expect(page.body.data.reviews).toHaveLength(2);

    // The artisan rates the customer back. That doesn't touch the artisan's own rating.
    await review(artisan, { jobId: one.jobId, overall: 5, tags: ['respectful'] }).expect(201);
    const both = await h.http
      .get(`/api/v1/reviews/jobs/${one.jobId}`)
      .set(bearer(first.accessToken))
      .expect(200);
    expect(both.body.data).toMatchObject({
      mine: { overall: 5, direction: 'customer_to_provider' },
      theirs: { overall: 5, direction: 'provider_to_customer', tags: ['respectful'] },
    });
    expect(await profile()).toMatchObject({ rating: 4.5, reviewCount: 2 });
  });

  it('only takes one review per person, after the job is completed and within 30 days', async () => {
    const customer = await readyCustomer(h);
    const finished = await finishedJob(h, customer, artisan);
    expect((await review(customer, customerReview(finished.jobId, 5))).body.code).toBe('job_not_completed');

    await h.http.post(`/api/v1/jobs/${finished.jobId}/confirm`).set(bearer(customer.accessToken)).expect(200);
    await review(customer, customerReview(finished.jobId, 5)).expect(201);
    expect((await review(customer, customerReview(finished.jobId, 3))).body.code).toBe('already_reviewed');

    // Customers must rate the four aspects; artisans can't pick customer-only tags.
    const another = await readyCustomer(h);
    const late = await completedJob(h, another, artisan);
    await review(another, { jobId: late.jobId, overall: 5 }).expect(422);
    await review(artisan, { jobId: late.jobId, overall: 5, tags: ['on_time'] }).expect(422);

    const stranger = await readyCustomer(h);
    await review(stranger, customerReview(late.jobId, 1)).expect(404);

    // Moving the job's completion back stands in for waiting a month, since sign-ins expire with the clock.
    await h.container.db.prisma.job.update({
      where: { id: late.jobId },
      data: { completedAt: new Date(h.clock.now().getTime() - 31 * 24 * 3600 * 1000) },
    });
    expect((await review(another, customerReview(late.jobId, 5))).body.code).toBe('review_window_closed');
  });
});
