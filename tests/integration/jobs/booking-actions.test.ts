import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, finishedJob, openJob, paidJob, visitedJob, workingJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('admin actions on a booking', () => {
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
        { categorySlug: 'plumbing', fullName: 'Tunde Plumber', point: NEAR[0]!, phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  const asAdmin = (method: 'get' | 'post' | 'delete', path: string) =>
    h.http[method](`/api/v1/admin/jobs${path}`).set(bearer(admin.accessToken));
  const escrow = (jobId: string) => h.container.payments.api.escrowBalance(jobId);
  const listed = async (query: string) =>
    ((await asAdmin('get', `?${query}`).expect(200)).body.data as { id: string }[]).map((row) => row.id);
  const decisions = async (jobId: string) =>
    (
      (
        await h.http
          .get(`/api/v1/admin/decisions?subjectId=${jobId}`)
          .set(bearer(admin.accessToken))
          .expect(200)
      ).body.data as { action: string; details: Record<string, unknown> }[]
    ).map(({ action, details }) => ({ action, details }));
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body.data as {
      type: string;
      body: string;
    }[];

  it('keeps encrypted notes on a booking that only admins can read', async () => {
    const customer = await readyCustomer(h);
    const { job } = await openJob(h, customer, artisan);

    await asAdmin('post', `/${job.id}/notes`).send({ body: 'ok' }).expect(422);
    const added = await asAdmin('post', `/${job.id}/notes`)
      .send({ body: 'Customer called about the arrival time.' })
      .expect(201);
    expect(added.body.data).toMatchObject({
      jobId: job.id,
      authorId: admin.userId,
      authorName: expect.any(String),
      body: 'Customer called about the arrival time.',
    });
    await asAdmin('post', `/${job.id}/notes`).send({ body: 'Provider confirmed by phone.' }).expect(201);

    const notes = (await asAdmin('get', `/${job.id}/notes`).expect(200)).body.data as { body: string }[];
    expect(notes.map((note) => note.body).sort()).toEqual([
      'Customer called about the arrival time.',
      'Provider confirmed by phone.',
    ]);
    const row = await h.container.db.prisma.jobAdminNote.findFirstOrThrow({
      where: { id: added.body.data.id },
    });
    expect(Buffer.from(row.bodyCipher).toString('utf8')).not.toContain('arrival time');

    await h.http.get(`/api/v1/admin/jobs/${job.id}/notes`).set(bearer(customer.accessToken)).expect(403);
    await asAdmin('get', '/00000000-0000-4000-8000-000000000000/notes').expect(404);
  });

  it('escalates a booking into its own list and clears it, without telling either side', async () => {
    const customer = await readyCustomer(h);
    const { job } = await openJob(h, customer, artisan);

    const escalated = await asAdmin('post', `/${job.id}/escalate`)
      .send({ reason: 'Provider asked for cash.' })
      .expect(200);
    expect(escalated.body.data.escalation).toMatchObject({
      at: expect.any(String),
      by: { id: admin.userId, name: expect.any(String) },
      reason: 'Provider asked for cash.',
    });
    expect((await asAdmin('post', `/${job.id}/escalate`).send({ reason: 'Again' })).body.code).toBe(
      'already_escalated',
    );
    expect(await listed('escalated=true')).toEqual([job.id]);
    expect(await listed('escalated=false')).not.toContain(job.id);
    expect((await asAdmin('get', '?escalated=true').expect(200)).body.data[0].escalated).toBe(true);

    // The customer's own view of the job says nothing about it.
    const theirs = (await h.http.get(`/api/v1/jobs/${job.id}`).set(bearer(customer.accessToken)).expect(200))
      .body.data;
    expect(theirs).not.toHaveProperty('escalation');
    expect(JSON.stringify(theirs.timeline)).not.toContain('escalat');

    const cleared = await asAdmin('delete', `/${job.id}/escalate`).expect(200);
    expect(cleared.body.data.escalation).toBeNull();
    expect((await asAdmin('delete', `/${job.id}/escalate`)).body.code).toBe('not_escalated');
    expect(await listed('escalated=true')).toEqual([]);
    expect(await decisions(job.id)).toEqual(
      expect.arrayContaining([
        { action: 'jobs.booking_escalated', details: { reason: 'Provider asked for cash.' } },
        { action: 'jobs.escalation_cleared', details: { reason: 'Provider asked for cash.' } },
      ]),
    );
  });

  it('pauses a job so nothing moves and escrow is held, then lets it carry on', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await finishedJob(h, customer, artisan);
    expect(await escrow(jobId)).toBe(3_000_000);

    const paused = await asAdmin('post', `/${jobId}/pause`)
      .send({ reason: 'Customer reported a cash request.' })
      .expect(200);
    expect(paused.body.data.paused).toMatchObject({
      by: { id: admin.userId },
      reason: 'Customer reported a cash request.',
    });
    expect((await asAdmin('post', `/${jobId}/pause`).send({ reason: 'Again' })).body.code).toBe(
      'already_paused',
    );
    expect(
      (await asAdmin('get', '').expect(200)).body.data.find((row: { id: string }) => row.id === jobId).paused,
    ).toBe(true);

    // Both sides see it is paused, with no buttons and no reason, and can't move it on.
    const theirs = (await h.http.get(`/api/v1/jobs/${jobId}`).set(bearer(customer.accessToken)).expect(200))
      .body.data;
    expect(theirs).toMatchObject({ paused: { at: expect.any(String) }, actions: [] });
    expect(JSON.stringify(theirs)).not.toContain('cash request');
    expect((await act(h, customer, jobId, '/confirm')).body.code).toBe('job_paused');
    for (const user of [customer, artisan]) {
      expect((await notices(user)).map((notice) => notice.type)).toContain('paused_by_askmico');
    }

    // The 24 hours run out, but a paused job isn't paid out.
    await h.container.db.prisma.job.update({ where: { id: jobId }, data: { confirmBy: new Date(0) } });
    await h.container.sweep();
    expect(await escrow(jobId)).toBe(3_000_000);

    const resumed = await asAdmin('delete', `/${jobId}/pause`).expect(200);
    expect(resumed.body.data.paused).toBeNull();
    expect(new Date(resumed.body.data.completion.confirmBy).getTime()).toBeGreaterThan(
      h.clock.now().getTime(),
    );
    expect((await asAdmin('delete', `/${jobId}/pause`)).body.code).toBe('not_paused');
    await act(h, customer, jobId, '/confirm').expect(200);
    expect(await escrow(jobId)).toBe(0);
    expect((await decisions(jobId)).map((decision) => decision.action)).toEqual(
      expect.arrayContaining(['jobs.booking_paused', 'jobs.booking_resumed']),
    );

    expect((await asAdmin('post', `/${jobId}/pause`).send({ reason: 'Too late now' })).body.code).toBe(
      'job_closed',
    );
  });

  it('cancels a paid booking before the visit and gives the customer everything back', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await paidJob(h, customer, artisan);
    expect(await escrow(jobId)).toBe(3_000_000);

    await asAdmin('post', `/${jobId}/cancel`).send({ reason: 'short' }).expect(422);
    const cancelled = await asAdmin('post', `/${jobId}/cancel`)
      .send({ reason: 'The provider is not available any more.' })
      .expect(200);
    expect(cancelled.body.data).toMatchObject({
      status: 'cancelled',
      cancelled: { by: 'admin', reason: 'The provider is not available any more.' },
      money: { escrowKobo: 0 },
    });
    expect(cancelled.body.data.timeline.at(-1)).toMatchObject({
      type: 'cancelled_by_askmico',
      actor: 'admin',
      data: { refundedKobo: 3_000_000 },
    });
    expect(await escrow(jobId)).toBe(0);
    expect(await decisions(jobId)).toEqual([
      {
        action: 'jobs.booking_cancelled',
        details: { reason: 'The provider is not available any more.', refundedKobo: 3_000_000 },
      },
    ]);

    for (const user of [customer, artisan]) {
      expect(await notices(user)).toContainEqual(
        expect.objectContaining({
          type: 'cancelled_by_askmico',
          body: expect.stringContaining('The provider is not available any more'),
        }),
      );
    }
    expect(
      (await asAdmin('post', `/${jobId}/cancel`).send({ reason: 'Cancel it again please' })).body.code,
    ).toBe('cancel_not_allowed');
  });

  it('can let the artisan keep the fare after the visit, and leaves started work to disputes', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await visitedJob(h, customer, artisan);
    const cancelled = await asAdmin('post', `/${jobId}/cancel`)
      .send({ reason: 'Customer no longer needs the work done.', keepFare: true })
      .expect(200);
    expect(cancelled.body.data.timeline.at(-1).data).toMatchObject({
      fareKobo: 500_000,
      refundedKobo: 2_500_000,
    });
    expect(await escrow(jobId)).toBe(0);

    const second = await readyCustomer(h);
    const working = await workingJob(h, second, artisan);
    const refused = await asAdmin('post', `/${working.jobId}/cancel`)
      .send({ reason: 'Customer no longer needs the work done.' })
      .expect(409);
    expect(refused.body).toMatchObject({
      code: 'cancel_not_allowed',
      detail: expect.stringContaining('in progress'),
    });
  });
});
