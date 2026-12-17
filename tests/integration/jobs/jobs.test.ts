import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import {
  act,
  jobPhoto,
  jobUrl,
  openJob,
  paidJob,
  quoteBody,
  viewJob,
  visitedJob,
  workingJob,
} from '../../helpers/jobs.js';
import { NEAR, nextPhone, postProject, readyCustomer } from '../../helpers/marketplace.js';
import { payByCheckout, payazaWebhook } from '../../helpers/payments.js';

describe('jobs: quotes, the site visit and the work', () => {
  let h: Harness;
  let admin: SignedInUser;
  const plumbers: SignedInUser[] = [];

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    for (const [i, point] of NEAR.slice(0, 3).entries()) {
      const { artisan } = await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: `Tunde Plumber${i + 1}`, point, phone: nextPhone() },
        admin,
      );
      plumbers.push(artisan);
    }
  });
  afterAll(() => h.close());

  const escrow = (jobId: string) => h.container.payments.api.escrowBalance(jobId);
  const artisan = () => plumbers[0]!;
  // Read straight from the database while the clock is moved on, since sign-ins expire with it.
  const jobRow = async (jobId: string) =>
    (await h.container.db.prisma.job.findUnique({ where: { id: jobId } }))!;

  it('runs a job from the first quote to paying the artisan', async () => {
    const customer = await readyCustomer(h, 'Folake Adeyemi');
    const { project, job } = await openJob(h, customer, artisan());
    expect(job).toMatchObject({
      status: 'quoting',
      you: 'provider',
      reference: expect.stringMatching(/^JB-/),
    });
    expect(job.customer.name).toBe('Folake A****');
    expect(job.project.address).toBeNull();

    // A quote must price the transport fare, even at zero.
    const noFare = await act(h, artisan(), job.id, '/quotes', {
      ...quoteBody(h),
      charges: [{ kind: 'workmanship', label: 'Workmanship', amountKobo: 2_500_000 }],
    });
    expect(noFare.status).toBe(422);
    expect(noFare.body.code).toBe('charges_missing');

    const first = (await act(h, artisan(), job.id, '/quotes', quoteBody(h)).expect(201)).body.data;
    expect(first.status).toBe('quoted');
    expect(first.quotes[0]).toMatchObject({
      version: 1,
      kind: 'initial',
      totalKobo: 3_000_000,
      materialsBy: 'customer',
    });

    // The customer sends it back, and the artisan lowers the workmanship.
    const asked = await act(h, customer, job.id, `/quotes/${first.quotes[0].id}/request-changes`, {
      lines: ['workmanship'],
      note: 'Can you do better on workmanship?',
    }).expect(200);
    expect(asked.body.data.status).toBe('quoting');
    const second = (
      await act(
        h,
        artisan(),
        job.id,
        '/quotes',
        quoteBody(h, {
          charges: [
            { kind: 'workmanship', label: 'Workmanship', amountKobo: 2_200_000 },
            { kind: 'transport', label: 'Transport fare', amountKobo: 500_000 },
          ],
        }),
      ).expect(201)
    ).body.data;
    expect(second.quotes.map((quote: { status: string }) => quote.status)).toEqual([
      'changes_requested',
      'sent',
    ]);

    const seen = await viewJob(h, customer, job.id);
    expect(seen.quotes[1]).toMatchObject({
      version: 2,
      totalChangeKobo: -300_000,
      changesFromPrevious: [{ key: 'workmanship', beforeKobo: 2_500_000, afterKobo: 2_200_000 }],
    });
    expect(seen.actions).toContain('accept_quote');
    expect(seen.provider).toMatchObject({ id: artisan().userId, name: 'Tunde Plumber1' });

    const accepted = (await act(h, customer, job.id, `/quotes/${seen.quotes[1].id}/accept`).expect(200)).body
      .data;
    expect(accepted).toMatchObject({
      status: 'awaiting_payment',
      money: {
        agreedTotalKobo: 2_700_000,
        transportKobo: 500_000,
        payment: { purpose: 'deposit', amountKobo: 2_700_000 },
      },
    });
    const hired = await h.http
      .get(`/api/v1/projects/${project.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(hired.body.data.status).toBe('hired');

    // The street stays hidden from the artisan until the customer pays.
    expect((await viewJob(h, artisan(), job.id)).project.address).toBeNull();
    await payByCheckout(h, customer, accepted.money.payment.id);
    const paid = await viewJob(h, artisan(), job.id);
    expect(paid.status).toBe('scheduling');
    expect(paid.project.address).toMatchObject({ line: 'Plot 14, Admiralty Way' });
    expect(paid.customer.name).toBe('Folake Adeyemi');
    expect(await escrow(job.id)).toBe(2_700_000);

    // Booking the visit: nobody can accept their own suggestion.
    const startsAt = new Date(h.clock.now().getTime() + 24 * 3600 * 1000);
    const endsAt = new Date(startsAt.getTime() + 2 * 3600 * 1000);
    const proposed = (await act(h, customer, job.id, '/visits', { startsAt, endsAt }).expect(201)).body.data;
    const visitId = proposed.visit.proposals[0].id;
    expect((await act(h, customer, job.id, `/visits/${visitId}/accept`)).body.code).toBe('own_proposal');
    const booked = (await act(h, artisan(), job.id, `/visits/${visitId}/accept`).expect(200)).body.data;
    expect(booked).toMatchObject({ status: 'visit_booked', visit: { startsAt: startsAt.toISOString() } });

    await act(h, artisan(), job.id, '/visit/check-in').expect(200);
    const report = await act(h, artisan(), job.id, '/visit/report', {
      findings: 'The trap is cracked and one joint is loose.',
      photos: [await jobPhoto(h, artisan(), job.id)],
    }).expect(200);
    expect(report.body.data.files).toMatchObject([{ purpose: 'visit_photo' }]);
    expect((await act(h, artisan(), job.id, '/quotes/keep').expect(200)).body.data.status).toBe('ready');

    // The work: a task list first, every task ticked, then photos of the finished job.
    expect((await act(h, artisan(), job.id, '/start')).body.code).toBe('tasks_required');
    const planned = await h.http
      .put(jobUrl(job.id, '/tasks'))
      .set(bearer(artisan().accessToken))
      .send({ tasks: [{ title: 'Replace the trap', estimateMinutes: 45 }, { title: 'Reseal the joints' }] })
      .expect(200);
    const [trap, joints] = planned.body.data.tasks;
    await act(h, artisan(), job.id, '/start').expect(200);

    const half = await h.http
      .patch(jobUrl(job.id, `/tasks/${trap.id}`))
      .set(bearer(artisan().accessToken))
      .send({ done: true, photo: await jobPhoto(h, artisan(), job.id) })
      .expect(200);
    expect(half.body.data.progress).toEqual({ done: 1, total: 2, percent: 50 });
    await act(h, artisan(), job.id, '/updates', { note: 'Trap replaced, sealing next.' }).expect(201);

    const early = await act(h, artisan(), job.id, '/complete', {
      photos: [await jobPhoto(h, artisan(), job.id)],
    });
    expect(early.body.code).toBe('tasks_unfinished');
    await h.http
      .patch(jobUrl(job.id, `/tasks/${joints.id}`))
      .set(bearer(artisan().accessToken))
      .send({ done: true })
      .expect(200);
    const done = await act(h, artisan(), job.id, '/complete', {
      note: 'All fixed and tested.',
      photos: [await jobPhoto(h, artisan(), job.id)],
    }).expect(200);
    expect(done.body.data.status).toBe('awaiting_confirmation');
    expect(new Date(done.body.data.completion.confirmBy).getTime() - h.clock.now().getTime()).toBe(
      24 * 3600 * 1000,
    );

    const confirmed = (await act(h, customer, job.id, '/confirm').expect(200)).body.data;
    expect(confirmed.status).toBe('completed');
    expect(confirmed.money.escrowKobo).toBe(0);
    expect(confirmed.timeline.map((item: { type: string }) => item.type)).toEqual([
      'job_opened',
      'quote_sent',
      'quote_changes_requested',
      'quote_sent',
      'quote_accepted',
      'payment_received',
      'visit_proposed',
      'visit_booked',
      'visit_checked_in',
      'visit_report',
      'quote_kept',
      'tasks_set',
      'work_started',
      'task_done',
      'progress_update',
      'task_done',
      'completion_requested',
      'job_confirmed',
    ]);
    const earnings = await h.container.payments.api.earnings(artisan().userId, new Date(0));
    expect(earnings.earnedKobo).toBe(2_700_000);
    const screen = await h.http
      .get('/api/v1/banking/earnings?period=30d')
      .set(bearer(artisan().accessToken))
      .expect(200);
    expect(screen.body.data).toMatchObject({ earnedKobo: 2_700_000, availableKobo: 2_700_000 });
    await h.http.get('/api/v1/banking/earnings').set(bearer(customer.accessToken)).expect(403);
    const finished = await h.http
      .get(`/api/v1/projects/${project.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(finished.body.data.status).toBe('completed');
  });

  it("closes the other artisans' jobs once the customer accepts one quote", async () => {
    const customer = await readyCustomer(h);
    const project = (await postProject(h, customer)).body.data;
    const jobs: { id: string; artisan: SignedInUser }[] = [];
    for (const plumber of plumbers) {
      const inbox = await h.http
        .get('/api/v1/artisans/me/requests')
        .set(bearer(plumber.accessToken))
        .expect(200);
      const request = inbox.body.data.find((item: { title: string }) => item.title === project.title);
      if (!request) continue;
      const job = await h.http
        .post('/api/v1/jobs')
        .set(bearer(plumber.accessToken))
        .send({ requestId: request.id });
      await act(h, plumber, job.body.data.id, '/quotes', quoteBody(h)).expect(201);
      jobs.push({ id: job.body.data.id, artisan: plumber });
    }
    expect(jobs.length).toBeGreaterThanOrEqual(2);

    const compare = await h.http
      .get(`/api/v1/jobs?projectId=${project.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(compare.body.data).toHaveLength(jobs.length);
    expect(compare.body.data[0].latestQuote).toMatchObject({ totalKobo: 3_000_000, version: 1 });

    const [chosen, other] = jobs as [(typeof jobs)[0], (typeof jobs)[0]];
    const quoteId = (await viewJob(h, customer, chosen.id)).quotes[0].id;
    await act(h, customer, chosen.id, `/quotes/${quoteId}/accept`).expect(200);
    const closed = await viewJob(h, other.artisan, other.id);
    expect(closed).toMatchObject({
      status: 'cancelled',
      cancelled: { by: 'customer', reason: 'hired_someone_else' },
    });
  });

  it('tops up escrow when the revised quote is higher, and refunds the difference when it is lower', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await visitedJob(h, customer, artisan());
    const higher = quoteBody(h, {
      charges: [
        { kind: 'workmanship', label: 'Workmanship', amountKobo: 3_000_000 },
        { kind: 'transport', label: 'Transport fare', amountKobo: 500_000 },
        { kind: 'disposal', label: 'Disposal', amountKobo: 200_000 },
      ],
    });
    const revised = (await act(h, artisan(), jobId, '/quotes', higher).expect(201)).body.data;
    expect(revised.status).toBe('revised_quoted');
    expect(revised.quotes[1]).toMatchObject({ kind: 'revised', totalChangeKobo: 700_000 });

    const accepted = (await act(h, customer, jobId, `/quotes/${revised.quotes[1].id}/accept`).expect(200))
      .body.data;
    expect(accepted).toMatchObject({
      status: 'awaiting_top_up',
      money: { pendingTotalKobo: 3_700_000, payment: { purpose: 'top_up', amountKobo: 700_000 } },
    });
    await payByCheckout(h, customer, accepted.money.payment.id);
    const ready = await viewJob(h, customer, jobId);
    expect(ready).toMatchObject({
      status: 'ready',
      money: { agreedTotalKobo: 3_700_000, escrowKobo: 3_700_000 },
    });

    const second = await readyCustomer(h);
    const lower = await visitedJob(h, second, artisan());
    const cheaper = quoteBody(h, {
      charges: [
        { kind: 'workmanship', label: 'Workmanship', amountKobo: 1_500_000 },
        { kind: 'transport', label: 'Transport fare', amountKobo: 500_000 },
      ],
    });
    const down = (await act(h, artisan(), lower.jobId, '/quotes', cheaper).expect(201)).body.data;
    const done = (await act(h, second, lower.jobId, `/quotes/${down.quotes[1].id}/accept`).expect(200)).body
      .data;
    expect(done).toMatchObject({
      status: 'ready',
      money: { agreedTotalKobo: 2_000_000, escrowKobo: 2_000_000 },
    });
  });

  it('pays the artisan the transport fare when the customer rejects the revised quote', async () => {
    const customer = await readyCustomer(h);
    const { jobId, project } = await visitedJob(h, customer, artisan());
    const revised = (
      await act(
        h,
        artisan(),
        jobId,
        '/quotes',
        quoteBody(h, {
          charges: [
            { kind: 'workmanship', label: 'Workmanship', amountKobo: 6_000_000 },
            { kind: 'transport', label: 'Transport fare', amountKobo: 500_000 },
          ],
        }),
      ).expect(201)
    ).body.data;
    const rejected = await act(h, customer, jobId, `/quotes/${revised.quotes[1].id}/reject`, {
      reason: 'too_expensive',
    }).expect(200);
    expect(rejected.body.data).toMatchObject({ status: 'cancelled', money: { escrowKobo: 0 } });
    const fare = await h.container.payments.api.earnings(artisan().userId, new Date(0));
    expect(fare.transactions.some((item) => item.jobId === jobId && item.amountKobo === 500_000)).toBe(true);
    const reopened = await h.http
      .get(`/api/v1/projects/${project.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(reopened.body.data.status).toBe('open');
  });

  it('refunds the customer in full when the artisan declines the visit', async () => {
    const customer = await readyCustomer(h);
    const { jobId, project } = await paidJob(h, customer, artisan());
    const declined = await act(h, artisan(), jobId, '/visit/decline', { note: 'Fell sick' }).expect(200);
    expect(declined.body.data).toMatchObject({
      status: 'cancelled',
      cancelled: { by: 'provider' },
      money: { escrowKobo: 0 },
    });
    const reopened = await h.http
      .get(`/api/v1/projects/${project.id}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(reopened.body.data.status).toBe('open');
  });

  it('pays the artisan automatically when the customer does not respond in 24 hours', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan());
    const [task] = (await viewJob(h, artisan(), jobId)).tasks;
    await h.http
      .patch(jobUrl(jobId, `/tasks/${task.id}`))
      .set(bearer(artisan().accessToken))
      .send({ done: true });
    await act(h, artisan(), jobId, '/complete', { photos: [await jobPhoto(h, artisan(), jobId)] }).expect(
      200,
    );

    try {
      h.clock.advance(23 * 3600);
      await h.container.sweep();
      expect((await jobRow(jobId)).status).toBe('awaiting_confirmation');
      h.clock.advance(2 * 3600);
      await h.container.sweep();
      expect((await jobRow(jobId)).status).toBe('completed');
    } finally {
      h.clock.reset();
    }
    const released = await viewJob(h, customer, jobId);
    expect(released.money.escrowKobo).toBe(0);
    expect(released.timeline.at(-1)).toMatchObject({ type: 'auto_released', actor: 'system' });
  });

  it('adds small changes after a top-up, and sends big ones to AskMico first', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan());

    // The customer asks for more, the artisan prices it within 10%, and the top-up applies it.
    await act(h, customer, jobId, '/changes', { description: 'Also fix the bathroom tap.' }).expect(201);
    const asked = await viewJob(h, artisan(), jobId);
    const changeId = asked.changes[0].id;
    const priced = await act(h, artisan(), jobId, `/changes/${changeId}/price`, {
      charges: [{ kind: 'workmanship', label: 'Bathroom tap', amountKobo: 300_000 }],
    }).expect(200);
    expect(priced.body.data.changes[0]).toMatchObject({
      status: 'awaiting_customer',
      extraKobo: 300_000,
      checkedByAskMico: false,
    });
    const approved = (await act(h, customer, jobId, `/changes/${changeId}/approve`).expect(200)).body.data;
    expect(approved.money.payment).toMatchObject({ purpose: 'top_up', amountKobo: 300_000 });
    await payByCheckout(h, customer, approved.money.payment.id);
    expect(await viewJob(h, customer, jobId)).toMatchObject({
      status: 'in_progress',
      money: { agreedTotalKobo: 3_300_000, escrowKobo: 3_300_000 },
      changes: [{ status: 'applied' }],
    });

    // The artisan finds something big. AskMico checks it, the customer declines, and the fare waits.
    const noPhoto = await act(h, artisan(), jobId, '/changes', {
      description: 'The main pipe is rusted through.',
      charges: [{ kind: 'workmanship', label: 'Replace main pipe', amountKobo: 1_500_000 }],
      photos: [],
    });
    expect(noPhoto.status).toBe(422);
    await act(h, artisan(), jobId, '/changes', {
      description: 'The main pipe is rusted through.',
      charges: [{ kind: 'workmanship', label: 'Replace main pipe', amountKobo: 1_500_000 }],
      photos: [await jobPhoto(h, artisan(), jobId)],
    }).expect(201);
    const big = (await viewJob(h, customer, jobId)).changes[1];
    expect(big).toMatchObject({ status: 'awaiting_review', checkedByAskMico: true });
    expect((await act(h, customer, jobId, `/changes/${big.id}/approve`)).body.code).toBe('change_not_open');

    const queue = await h.http.get('/api/v1/admin/jobs/changes').set(bearer(admin.accessToken)).expect(200);
    expect(queue.body.data.map((item: { id: string }) => item.id)).toContain(big.id);
    await h.http
      .post(`/api/v1/admin/jobs/changes/${big.id}/review`)
      .set(bearer(admin.accessToken))
      .send({ approve: true })
      .expect(200);
    const declined = await act(h, customer, jobId, `/changes/${big.id}/decline`, {
      reason: 'too_expensive',
    }).expect(200);
    expect(declined.body.data).toMatchObject({
      status: 'cancelled',
      money: { escrowKobo: 500_000 },
      changes: [{}, { status: 'declined', heldKobo: 500_000 }],
    });

    await h.http
      .post(`/api/v1/admin/jobs/changes/${big.id}/settle`)
      .set(bearer(admin.accessToken))
      .send({ outcome: 'provider' })
      .expect(200);
    expect(await h.container.payments.api.escrowBalance(jobId)).toBe(0);
    const decisions = await h.http
      .get(`/api/v1/admin/decisions?subjectId=${big.id}`)
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(decisions.body.data).toMatchObject([
      { action: 'jobs.held_fare_settled', details: { heldKobo: 500_000, paidTo: 'provider' }, intact: true },
      { action: 'jobs.change_approved', details: { jobId }, intact: true },
    ]);
  });

  it('lets only whoever asked for a change withdraw it, while it is still open', async () => {
    const customer = await readyCustomer(h);
    const { jobId } = await workingJob(h, customer, artisan());
    await act(h, customer, jobId, '/changes', { description: 'Also fix the kitchen tap.' }).expect(201);
    const changeId = (await viewJob(h, customer, jobId)).changes[0].id as string;

    const notTheirs = await act(h, artisan(), jobId, `/changes/${changeId}/withdraw`).expect(403);
    expect(notTheirs.body.code).toBe('not_your_change');
    const withdrawn = await act(h, customer, jobId, `/changes/${changeId}/withdraw`).expect(200);
    expect(withdrawn.body.data).toMatchObject({ status: 'in_progress', changes: [{ status: 'withdrawn' }] });
    const again = await act(h, customer, jobId, `/changes/${changeId}/withdraw`).expect(409);
    expect(again.body.code).toBe('change_not_open');

    // With nothing open, a new change can be asked for.
    await act(h, customer, jobId, '/changes', { description: 'Fix the kitchen tap after all.' }).expect(201);
  });

  it('lets the customer cancel before work starts, keeping the fare for the artisan after the visit', async () => {
    const customer = await readyCustomer(h);
    const { project } = await paidJob(h, customer, artisan());
    // Paid jobs block cancelling the whole project; the job has to be cancelled on its own.
    const blocked = await h.http
      .post(`/api/v1/projects/${project.id}/cancel`)
      .set(bearer(customer.accessToken));
    expect(blocked.body.code).toBe('job_holds_money');

    const second = await readyCustomer(h);
    const visited = await visitedJob(h, second, artisan());
    const cancelled = await act(h, second, visited.jobId, '/cancel', { reason: 'Changed my plans' }).expect(
      200,
    );
    expect(cancelled.body.data).toMatchObject({ status: 'cancelled', money: { escrowKobo: 0 } });
    expect(cancelled.body.data.timeline.at(-1).data).toMatchObject({
      fareKobo: 500_000,
      refundedKobo: 2_500_000,
    });

    const third = await readyCustomer(h);
    const working = await workingJob(h, third, artisan());
    expect((await act(h, third, working.jobId, '/cancel')).body.code).toBe('cancel_not_allowed');
  });

  it('sends back money that arrives after the job is closed', async () => {
    const customer = await readyCustomer(h);
    const { job } = await openJob(h, customer, artisan());
    const quoted = (await act(h, artisan(), job.id, '/quotes', quoteBody(h)).expect(201)).body.data;
    await act(h, customer, job.id, `/quotes/${quoted.quotes[0].id}/accept`).expect(200);
    const [deposit] = await h.container.payments.api.listForJob(job.id);
    await act(h, customer, job.id, '/cancel', { reason: 'Changed my plans' }).expect(200);
    const refundsBefore = h.payaza.refunds.length;
    const paid = (reference: string, naira: number) =>
      payazaWebhook(h, {
        transaction_status: 'Funds Received',
        merchant_reference: reference,
        amount_received: naira,
      }).expect(200);

    // The customer finishes the checkout they had already opened.
    await paid(deposit!.reference, 30_000);
    expect(await escrow(job.id)).toBe(0);
    expect(h.payaza.refunds.slice(refundsBefore)).toEqual([
      { transactionReference: 'PZ-WEBHOOK', amountKobo: 3_000_000 },
    ]);

    // A request still open when the job closed is caught by the job itself.
    const straggler = await h.container.payments.api.request({
      jobId: job.id,
      payerId: customer.userId,
      purpose: 'deposit',
      amountKobo: 3_000_000,
      description: 'Leak repair',
    });
    await paid(straggler.reference, 30_000);
    expect(await escrow(job.id)).toBe(0);
    expect(h.payaza.refunds.slice(refundsBefore)).toHaveLength(2);
    const view = await viewJob(h, customer, job.id);
    expect(view).toMatchObject({ status: 'cancelled' });
    expect(view.timeline.at(-1)).toMatchObject({ type: 'late_payment_refunded' });
  });

  it('keeps jobs private to the two people on them', async () => {
    const customer = await readyCustomer(h);
    const { job } = await openJob(h, customer, artisan());
    const stranger = await readyCustomer(h);
    await h.http.get(jobUrl(job.id)).set(bearer(stranger.accessToken)).expect(404);
    await h.http.get(jobUrl(job.id)).set(bearer(plumbers[1]!.accessToken)).expect(404);
    expect((await act(h, customer, job.id, '/quotes', quoteBody(h))).status).toBe(403);
  });
});
