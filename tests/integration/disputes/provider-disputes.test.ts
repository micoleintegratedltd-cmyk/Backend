import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { finishedJob, viewJob, workingJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('disputes raised by providers, and taking a dispute back', () => {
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

  const raise = (user: SignedInUser, jobId: string, reason: string) =>
    h.http.post('/api/v1/disputes').set(bearer(user.accessToken)).send({
      jobId,
      reason,
      description: 'The work is finished but nothing has happened for days now.',
    });
  const post = (user: SignedInUser, path: string, body: object = {}) =>
    h.http.post(`/api/v1/disputes${path}`).set(bearer(user.accessToken)).send(body);
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body.data as {
      type: string;
      title: string;
    }[];

  it('lets the provider raise one, the customer answer it, and AskMico decide', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await finishedJob(h, customer, artisan);

    // Each side has its own reasons.
    expect((await raise(artisan, jobId, 'poor_quality')).status).toBe(422);
    const opened = await raise(artisan, jobId, 'customer_not_confirming').expect(201);
    const caseId = opened.body.data.id as string;
    expect(opened.body.data).toMatchObject({
      status: 'awaiting_customer',
      openedBy: 'provider',
      respondent: 'customer',
      you: 'provider',
    });
    expect((await viewJob(h, customer, jobId)).status).toBe('disputed');
    expect((await notices(customer))[0]).toMatchObject({
      type: 'dispute_opened',
      title: 'Your provider raised a dispute',
    });

    // Only the customer answers it.
    expect(
      (await post(artisan, `/${caseId}/respond`, { response: 'Answering my own dispute.' })).status,
    ).toBe(404);
    const answered = await post(customer, `/${caseId}/respond`, {
      response: 'I was travelling and could not check the work until today.',
    }).expect(200);
    expect(answered.body.data).toMatchObject({
      status: 'under_review',
      you: 'customer',
      response: 'I was travelling and could not check the work until today.',
    });
    expect(answered.body.data.timeline.map((e: { type: string }) => e.type)).toEqual([
      'dispute_opened',
      'customer_responded',
    ]);

    const decided = await h.http
      .post(`/api/v1/admin/disputes/${caseId}/decide`)
      .set(bearer(admin.accessToken))
      .send({ outcome: 'release', note: 'The photos show the work was done.' })
      .expect(200);
    expect(decided.body.data).toMatchObject({ status: 'resolved', decision: { outcome: 'release' } });
    expect((await viewJob(h, customer, jobId)).status).toBe('completed');
  });

  it("goes to AskMico when the customer doesn't answer in 24 hours", async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await finishedJob(h, customer, artisan);
    const caseId = (await raise(artisan, jobId, 'customer_unreachable').expect(201)).body.data.id as string;
    try {
      h.clock.advance(25 * 3600);
      await h.container.sweep();
    } finally {
      h.clock.reset();
    }
    const seen = await h.http
      .get(`/api/v1/admin/disputes/${caseId}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(seen.body.data.status).toBe('under_review');
    expect(seen.body.data.timeline.map((e: { type: string }) => e.type)).toContain(
      'customer_did_not_respond',
    );
  });

  it('lets whoever raised it withdraw it, putting the job back where it was', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan);
    const caseId = (await raise(customer, jobId, 'poor_quality').expect(201)).body.data.id as string;

    expect((await post(artisan, `/${caseId}/withdraw`)).body.code).toBe('not_case_opener');
    const withdrawn = await post(customer, `/${caseId}/withdraw`, {
      note: 'We sorted it out on site.',
    }).expect(200);
    expect(withdrawn.body.data.status).toBe('withdrawn');
    expect(withdrawn.body.data.timeline.at(-1)).toMatchObject({
      type: 'withdrawn',
      note: 'We sorted it out on site.',
    });
    expect((await viewJob(h, customer, jobId)).status).toBe('in_progress');
    expect((await notices(artisan))[0]).toMatchObject({ type: 'dispute_withdrawn' });

    // A withdrawn case is closed for good.
    expect((await post(customer, `/${caseId}/withdraw`)).body.code).toBe('case_closed');
    expect(
      (await post(artisan, `/${caseId}/respond`, { response: 'Too late to answer this one.' })).body.code,
    ).toBe('case_closed');
    const decide = await h.http
      .post(`/api/v1/admin/disputes/${caseId}/decide`)
      .set(bearer(admin.accessToken))
      .send({ outcome: 'release', note: 'Nothing to decide here.' });
    expect(decide.body.code).toBe('case_closed');
    // The job can be disputed again later.
    await raise(customer, jobId, 'poor_quality').expect(201);
  });

  it('sends finished work back to the customer to confirm, with a fresh window', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await finishedJob(h, customer, artisan);
    const before = (await viewJob(h, customer, jobId)).completion.confirmBy as string;
    const caseId = (await raise(artisan, jobId, 'customer_not_confirming').expect(201)).body.data
      .id as string;
    h.clock.advance(600);
    try {
      await post(artisan, `/${caseId}/withdraw`).expect(200);
    } finally {
      h.clock.reset();
    }
    const job = await viewJob(h, customer, jobId);
    expect(job.status).toBe('awaiting_confirmation');
    expect(before).toEqual(expect.any(String));
    expect(new Date(job.completion.confirmBy as string).getTime()).toBeGreaterThan(
      new Date(before).getTime(),
    );
  });
});
