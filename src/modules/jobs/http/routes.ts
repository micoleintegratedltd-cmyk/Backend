import { Router, type Response } from 'express';
import { nextCursor, partyOf } from '../../../shared/kernel/index.js';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { JobsServices } from '../application/services.js';
import { toAdminJobRow, toAdminJobView } from '../application/admin-views.js';
import { toChangeView, toJobSummary, toJobView } from '../application/views.js';
import * as schema from './schemas.js';

// /jobs: the work between one customer and one provider, from the first quote to payment.
export function jobRoutes(services: JobsServices, guards: AuthGuards): Router {
  const router = Router();
  const { jobs, quotes, visits, plans, work, changes, earlyPayouts, context } = services;
  const customer = guards.requireRole('customer');
  const provider = guards.requireProvider;
  router.use(guards.authenticate);

  // Most actions answer with the whole job as the caller now sees it.
  const sendJob = async (res: Response, userId: string, jobId: string, status = 200) => {
    const { job, party } = await jobs.get(userId, jobId);
    res.status(status).json({ data: await toJobView(context, job, party) });
  };

  router.get('/', async (req, res) => {
    const auth = currentAuth(req);
    const { status, projectId } = schema.listFilter.parse(req.query);
    const party = partyOf(auth.role);
    const list = await jobs.list(auth.userId, party, status, projectId);
    const ids = list.map((job) => job.id);
    const [latest, tasks] = await Promise.all([context.quotes.latest(ids), context.work.taskCounts(ids)]);
    res.json({
      data: await Promise.all(
        list.map((job) => toJobSummary(context, job, party, latest.get(job.id), tasks.get(job.id))),
      ),
    });
  });

  // Every job the provider has quoted, with its latest quote, newest first. Registered before /:id.
  router.get('/quotes', provider, async (req, res) => {
    const auth = currentAuth(req);
    const { status } = schema.quoteListFilter.parse(req.query);
    const groups = {
      open: ['sent', 'changes_requested'],
      accepted: ['accepted'],
      closed: ['rejected', 'superseded'],
      all: null,
    } as const;
    const list = await jobs.list(auth.userId, 'provider', 'all');
    const latest = await context.quotes.latest(list.map((job) => job.id));
    const wanted = groups[status] as readonly string[] | null;
    const quoted = list
      .filter((job) => latest.has(job.id) && (!wanted || wanted.includes(latest.get(job.id)!.status)))
      .sort((a, b) => latest.get(b.id)!.sentAt.getTime() - latest.get(a.id)!.sentAt.getTime());
    res.json({
      data: await Promise.all(
        quoted.map(async (job) => {
          const quote = latest.get(job.id)!;
          return {
            ...(await toJobSummary(context, job, 'provider', quote, undefined)),
            sentAt: quote.sentAt,
          };
        }),
      ),
    });
  });

  // The home screen for whoever is signed in. Registered before /:id so it isn't read as a job id.
  router.get('/dashboard', async (req, res) => {
    const auth = currentAuth(req);
    const party = partyOf(auth.role);
    res.json({ data: await services.dashboard.forUser(auth.userId, party) });
  });

  router.post('/', provider, guards.unrestricted, async (req, res) => {
    const { requestId } = schema.openJobSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    const job = await jobs.open(userId, requestId);
    await sendJob(res, userId, job.id, 201);
  });

  router.post('/:id/files/upload', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await work.beginUpload(currentAuth(req).userId, id, file) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { job, party } = await jobs.get(currentAuth(req).userId, id);
    if (party === 'customer') await quotes.markViewed(job);
    res.json({ data: await toJobView(context, job, party) });
  });

  router.post('/:id/cancel', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.reasonSchema.parse(req.body ?? {});
    const userId = currentAuth(req).userId;
    await jobs.cancel(userId, id, reason);
    await sendJob(res, userId, id);
  });

  // Quotes
  router.post('/:id/quotes', provider, guards.unrestricted, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.quoteSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await quotes.send(userId, id, input);
    await sendJob(res, userId, id, 201);
  });

  router.post('/:id/quotes/keep', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await quotes.keepOriginal(userId, id);
    await sendJob(res, userId, id);
  });

  router.post('/:id/quotes/:quoteId/accept', customer, async (req, res) => {
    const { id, quoteId } = schema.quoteParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await quotes.accept(userId, id, quoteId);
    await sendJob(res, userId, id);
  });

  router.post('/:id/quotes/:quoteId/request-changes', customer, async (req, res) => {
    const { id, quoteId } = schema.quoteParam.parse(req.params);
    const input = schema.quoteChangesSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await quotes.requestChanges(userId, id, quoteId, input);
    await sendJob(res, userId, id);
  });

  router.post('/:id/quotes/:quoteId/reject', customer, async (req, res) => {
    const { id, quoteId } = schema.quoteParam.parse(req.params);
    const input = schema.quoteRejectSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await quotes.reject(userId, id, quoteId, input);
    await sendJob(res, userId, id);
  });

  // Early payout (Business Plus): the provider asks for part of the escrow while the work goes on.
  router.post('/:id/early-payout', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.earlyPayoutSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await earlyPayouts.request(userId, id, input);
    await sendJob(res, userId, id, 201);
  });

  router.post('/:id/early-payout/accept', customer, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await earlyPayouts.accept(userId, id);
    await sendJob(res, userId, id);
  });

  router.post('/:id/early-payout/decline', customer, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { note } = schema.noteSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await earlyPayouts.decline(userId, id, note ?? null);
    await sendJob(res, userId, id);
  });

  // The site visit
  router.get('/:id/visit-slots', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const slots = await visits.slots(currentAuth(req).userId, id);
    res.json({ data: { timezone: 'Africa/Lagos', slots } });
  });

  router.post('/:id/visits', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.visitSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await visits.propose(userId, id, input);
    await sendJob(res, userId, id, 201);
  });

  router.post('/:id/visits/:visitId/accept', async (req, res) => {
    const { id, visitId } = schema.visitParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await visits.accept(userId, id, visitId);
    await sendJob(res, userId, id);
  });

  router.post('/:id/visit/decline', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { note } = schema.noteSchema.parse(req.body ?? {});
    const userId = currentAuth(req).userId;
    await visits.decline(userId, id, note);
    await sendJob(res, userId, id);
  });

  router.post('/:id/visit/check-in', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await visits.checkIn(userId, id);
    await sendJob(res, userId, id);
  });

  router.post('/:id/visit/report', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.visitReportSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await visits.report(userId, id, input);
    await sendJob(res, userId, id);
  });

  // Getting ready for the work
  router.put('/:id/materials-plan', customer, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { plan } = schema.materialsPlanSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await plans.setMaterialsPlan(userId, id, plan);
    await sendJob(res, userId, id);
  });

  router.put('/:id/start', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { startsAt } = schema.startPlanSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await plans.planStart(userId, id, startsAt);
    await sendJob(res, userId, id);
  });

  // The work
  router.put('/:id/tasks', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { tasks } = schema.tasksSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await work.setTasks(userId, id, tasks);
    await sendJob(res, userId, id);
  });

  router.post('/:id/start', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await work.start(userId, id);
    await sendJob(res, userId, id);
  });

  router.patch('/:id/tasks/:taskId', provider, async (req, res) => {
    const { id, taskId } = schema.taskParam.parse(req.params);
    const input = schema.tickSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await work.tick(userId, id, taskId, input);
    await sendJob(res, userId, id);
  });

  router.post('/:id/updates', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.updateSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await work.postUpdate(userId, id, input);
    await sendJob(res, userId, id, 201);
  });

  router.post('/:id/complete', provider, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.completeSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await work.complete(userId, id, input);
    await sendJob(res, userId, id);
  });

  router.post('/:id/confirm', customer, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await work.confirm(userId, id);
    await sendJob(res, userId, id);
  });

  // Changes once work has started
  router.post('/:id/changes', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const auth = currentAuth(req);
    if (partyOf(auth.role) === 'provider')
      await changes.propose(auth.userId, id, schema.proposeChangeSchema.parse(req.body));
    else await changes.ask(auth.userId, id, schema.askChangeSchema.parse(req.body).description);
    await sendJob(res, auth.userId, id, 201);
  });

  router.post('/:id/changes/:changeId/price', provider, async (req, res) => {
    const { id, changeId } = schema.changeParam.parse(req.params);
    const input = schema.changePriceSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await changes.price(userId, id, changeId, input);
    await sendJob(res, userId, id);
  });

  router.post('/:id/changes/:changeId/approve', customer, async (req, res) => {
    const { id, changeId } = schema.changeParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await changes.approve(userId, id, changeId);
    await sendJob(res, userId, id);
  });

  router.post('/:id/changes/:changeId/decline', customer, async (req, res) => {
    const { id, changeId } = schema.changeParam.parse(req.params);
    const input = schema.declineChangeSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await changes.decline(userId, id, changeId, input);
    await sendJob(res, userId, id);
  });

  router.post('/:id/changes/:changeId/follow-up', provider, async (req, res) => {
    const { id, changeId } = schema.changeParam.parse(req.params);
    const input = schema.followUpSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await changes.followUp(userId, id, changeId, input);
    await sendJob(res, userId, id);
  });

  router.post('/:id/changes/:changeId/withdraw', async (req, res) => {
    const { id, changeId } = schema.changeParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await changes.withdraw(userId, id, changeId);
    await sendJob(res, userId, id);
  });

  return router;
}

// /admin/jobs: looking up bookings, checking big price changes and settling held transport fares.
export function adminJobRoutes(services: JobsServices, guards: AuthGuards): Router {
  const router = Router();
  const { changes, jobs, bookings, context } = services;
  router.use(guards.authenticate, guards.requireAdmin('bookings'));
  // Changing what happens to a booking or its money needs more than reading it.
  const acts = guards.requireAdmin('booking_actions');

  router.get('/', async (req, res) => {
    const { status, reference, escalated, cursor, limit } = schema.adminSearch.parse(req.query);
    const list = await jobs.search({ status, idSuffix: reference, escalated, before: cursor, limit });
    res.json({
      data: await Promise.all(list.map((job) => toAdminJobRow(context, job))),
      nextCursor: nextCursor(list, limit, (job) => job.updatedAt),
    });
  });

  router.get('/changes', async (req, res) => {
    const { cursor, limit } = schema.changeQueueQuery.parse(req.query);
    const list = await changes.forAdmin(limit, cursor);
    res.json({
      data: list.map((change) => ({ ...toChangeView(change), jobId: change.jobId })),
      nextCursor: nextCursor(list, limit),
    });
  });

  router.post('/changes/:id/review', acts, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.reviewChangeSchema.parse(req.body);
    const change = await changes.review(currentAuth(req).userId, id, input);
    res.json({ data: { ...toChangeView(change), jobId: change.jobId } });
  });

  router.post('/changes/:id/settle', acts, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.settleHeldSchema.parse(req.body);
    const change = await changes.settleHeld(currentAuth(req).userId, id, input);
    res.json({ data: { ...toChangeView(change), jobId: change.jobId } });
  });

  // Registered after /changes so that path isn't read as a job id.
  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toAdminJobView(context, await jobs.forAdmin(id)) });
  });

  router.get('/:id/notes', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await bookings.notes(id) });
  });

  router.post('/:id/notes', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { body } = schema.bookingNoteSchema.parse(req.body);
    res.status(201).json({ data: await bookings.addNote(currentAuth(req).userId, id, body) });
  });

  router.post('/:id/escalate', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.escalateSchema.parse(req.body);
    const job = await bookings.escalate(currentAuth(req).userId, id, reason);
    res.json({ data: await toAdminJobView(context, job) });
  });

  router.delete('/:id/escalate', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const job = await bookings.clearEscalation(currentAuth(req).userId, id);
    res.json({ data: await toAdminJobView(context, job) });
  });

  router.post('/:id/pause', acts, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.pauseSchema.parse(req.body);
    const job = await bookings.pause(currentAuth(req).userId, id, reason);
    res.json({ data: await toAdminJobView(context, job) });
  });

  router.delete('/:id/pause', acts, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const job = await bookings.resume(currentAuth(req).userId, id);
    res.json({ data: await toAdminJobView(context, job) });
  });

  router.post('/:id/cancel', acts, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.adminCancelSchema.parse(req.body);
    const job = await bookings.cancel(currentAuth(req).userId, id, input);
    res.json({ data: await toAdminJobView(context, job) });
  });

  return router;
}
