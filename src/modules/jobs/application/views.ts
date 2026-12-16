import { firstName, maskName, shortRef } from '../../../shared/kernel/index.js';
import { showsExactAddress, type Job, type Party } from '../domain/job.js';
import { compareCharges, type Quote } from '../domain/quote.js';
import { OPEN_CHANGE_STATUSES, progressPercent, type ChangeRequest, type JobFile } from '../domain/work.js';
import type { JobsContext } from './context.js';

// What each side can do next, so the apps can show the right buttons.
function nextActions(
  job: Job,
  party: Party,
  latest: Quote | undefined,
  openChange: ChangeRequest | null,
): string[] {
  const customer = party === 'customer';
  const quoteOpen = latest?.status === 'sent';
  switch (job.status) {
    case 'quoting':
      return customer ? ['cancel'] : ['send_quote', 'cancel'];
    case 'quoted':
    case 'revised_quoted':
      return customer
        ? quoteOpen
          ? ['accept_quote', 'request_quote_changes', 'reject_quote', 'cancel']
          : ['cancel']
        : job.status === 'quoted'
          ? ['send_quote', 'cancel']
          : ['send_quote'];
    case 'awaiting_payment':
    case 'awaiting_top_up':
      return customer ? ['pay', 'cancel'] : [];
    case 'scheduling':
      return customer
        ? ['propose_visit', 'accept_visit', 'cancel']
        : ['propose_visit', 'accept_visit', 'decline_visit', 'cancel'];
    case 'visit_booked':
      return customer
        ? ['propose_visit', 'cancel']
        : ['check_in', 'propose_visit', 'decline_visit', 'cancel'];
    case 'visited':
      return customer ? ['cancel'] : ['report_visit', 'send_quote', 'keep_quote', 'cancel'];
    case 'ready':
      return customer ? ['cancel'] : ['set_tasks', 'start', 'cancel'];
    case 'in_progress':
      if (openChange) return ['respond_change'];
      return customer
        ? ['request_change', 'dispute']
        : ['tick_task', 'post_update', 'propose_change', 'complete'];
    case 'awaiting_confirmation':
      return customer ? ['confirm', 'dispute'] : [];
    default:
      return [];
  }
}

const fileView = async (ctx: JobsContext, file: JobFile) => ({
  id: file.id,
  purpose: file.purpose,
  contentType: file.contentType,
  size: file.size,
  taskId: file.taskId,
  updateId: file.updateId,
  changeRequestId: file.changeRequestId,
  url: await ctx.uploads.downloadUrl(file.key),
  createdAt: file.createdAt,
});

const quoteView = (quote: Quote, previous: Quote | undefined) => ({
  id: quote.id,
  version: quote.version,
  kind: quote.kind,
  status: quote.status,
  charges: quote.charges,
  materials: quote.materials,
  materialsBy: 'customer' as const,
  totalKobo: quote.totalKobo,
  transportKobo: quote.transportKobo,
  durationDays: quote.durationDays,
  warrantyMonths: quote.warrantyMonths,
  approach: quote.approach,
  note: quote.note,
  validUntil: quote.validUntil,
  sentAt: quote.sentAt,
  viewedAt: quote.viewedAt,
  respondedAt: quote.respondedAt,
  response: { note: quote.responseNote, rejectReason: quote.rejectReason, flaggedLines: quote.flaggedLines },
  changesFromPrevious: previous ? compareCharges(previous.charges, quote.charges) : [],
  totalChangeKobo: previous ? quote.totalKobo - previous.totalKobo : null,
});

const changeView = (change: ChangeRequest) => ({
  id: change.id,
  initiatedBy: change.initiatedBy,
  description: change.description,
  status: change.status,
  previousTotalKobo: change.previousTotalKobo,
  newTotalKobo: change.newTotalKobo,
  extraKobo: change.newTotalKobo === null ? null : change.newTotalKobo - change.previousTotalKobo,
  charges: change.charges,
  materials: change.materials,
  note: change.note,
  checkedByAskMico: change.needsReview,
  reviewNote: change.reviewNote,
  declineReason: change.declineReason,
  declineNote: change.declineNote,
  heldKobo: change.heldKobo,
  heldOutcome: change.heldOutcome,
  respondedAt: change.respondedAt,
  createdAt: change.createdAt,
});

async function people(ctx: JobsContext, job: Job, party: Party) {
  const project = await ctx.projects.get(job.projectId);
  if (party === 'customer') {
    const [card] = await ctx.discovery.cards([job.providerId], project?.approxPoint ?? null);
    const user = card ? null : await ctx.identity.getUser(job.providerId);
    return { project, other: { provider: card ?? { id: job.providerId, name: user?.fullName ?? null } } };
  }
  const user = await ctx.identity.getUser(job.customerId);
  // The artisan sees the customer's full name only once they are booked and paid.
  const name = user ? (showsExactAddress(job.status) ? user.fullName : maskName(user.fullName)) : null;
  return {
    project,
    other: { customer: { id: job.customerId, name, firstName: user ? firstName(user.fullName) : null } },
  };
}

async function labels(ctx: JobsContext, job: Job) {
  const [category, services] = await Promise.all([
    ctx.catalog.getCategory(job.categoryId),
    job.serviceId ? ctx.catalog.getServices([job.serviceId]) : Promise.resolve([]),
  ]);
  return {
    category: category ? { id: category.id, name: category.name, slug: category.slug } : null,
    service: services[0] ? { id: services[0].id, name: services[0].name } : null,
  };
}

// One row in a job list: who it's with, where it's up to, and the price.
export async function toJobSummary(
  ctx: JobsContext,
  job: Job,
  party: Party,
  latest: Quote | undefined,
  tasks: { done: number; total: number } | undefined,
) {
  const [{ other }, names] = await Promise.all([people(ctx, job, party), labels(ctx, job)]);
  return {
    id: job.id,
    reference: shortRef('JB', job.id),
    projectId: job.projectId,
    status: job.status,
    title: job.title,
    ...names,
    ...other,
    latestQuote: latest
      ? {
          id: latest.id,
          version: latest.version,
          status: latest.status,
          totalKobo: latest.totalKobo,
          validUntil: latest.validUntil,
          durationDays: latest.durationDays,
          warrantyMonths: latest.warrantyMonths,
        }
      : null,
    agreedTotalKobo: job.agreedTotalKobo,
    progress: tasks
      ? {
          done: tasks.done,
          total: tasks.total,
          percent: tasks.total ? Math.round((tasks.done / tasks.total) * 100) : 0,
        }
      : null,
    visitStartsAt: job.visitStartsAt,
    confirmBy: job.confirmBy,
    updatedAt: job.updatedAt,
  };
}

// Everything about one job, from one side's point of view.
export async function toJobView(ctx: JobsContext, job: Job, party: Party) {
  const [
    { project, other },
    names,
    quotes,
    visits,
    tasks,
    updates,
    files,
    changes,
    payments,
    escrowKobo,
    activity,
  ] = await Promise.all([
    people(ctx, job, party),
    labels(ctx, job),
    ctx.quotes.list(job.id),
    ctx.visits.list(job.id),
    ctx.work.tasks(job.id),
    ctx.work.updates(job.id),
    ctx.work.files(job.id),
    ctx.changes.list(job.id),
    ctx.payments.listForJob(job.id),
    ctx.payments.escrowBalance(job.id),
    ctx.jobs.activities(job.id),
  ]);
  const exact = party === 'customer' || showsExactAddress(job.status);
  const [address, attachments, fileViews] = await Promise.all([
    exact ? ctx.projects.exactAddress(job.projectId) : Promise.resolve(null),
    ctx.projects.attachments(job.projectId),
    Promise.all(files.map((file) => fileView(ctx, file))),
  ]);
  const latest = quotes.at(-1);
  const openChange = changes.find((change) => OPEN_CHANGE_STATUSES.includes(change.status)) ?? null;
  const openPayment = payments.find(
    (payment) => payment.status === 'pending' || payment.status === 'submitted',
  );

  return {
    id: job.id,
    reference: shortRef('JB', job.id),
    status: job.status,
    you: party,
    title: job.title,
    ...names,
    ...other,
    project: project
      ? {
          id: project.id,
          reference: shortRef('PJ', project.id),
          description: project.description,
          siteAccess: project.siteAccess,
          preferredDate: project.preferredDate,
          timeSlot: project.timeSlot,
          budget: project.budget,
          location: { state: project.state, area: project.area, approxPoint: project.approxPoint },
          address,
          exactAddressShared: exact,
          attachments,
        }
      : null,
    money: {
      agreedTotalKobo: job.agreedTotalKobo,
      pendingTotalKobo: job.pendingTotalKobo,
      transportKobo: job.transportKobo,
      escrowKobo,
      payment:
        openPayment && party === 'customer'
          ? {
              id: openPayment.id,
              purpose: openPayment.purpose,
              amountKobo: openPayment.amountKobo,
              status: openPayment.status,
            }
          : null,
    },
    quotes: quotes.map((quote, i) => quoteView(quote, quotes[i - 1])),
    visit: {
      startsAt: job.visitStartsAt,
      endsAt: job.visitEndsAt,
      checkedInAt: job.visitCheckedInAt,
      findings: job.visitFindings,
      extraMaterials: job.visitExtraMaterials,
      proposals: visits.map((visit) => ({
        id: visit.id,
        proposedBy: visit.proposedBy,
        startsAt: visit.startsAt,
        endsAt: visit.endsAt,
        note: visit.note,
        status: visit.status,
        mine: visit.proposedBy === party,
      })),
    },
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      estimateMinutes: task.estimateMinutes,
      done: task.doneAt !== null,
      doneAt: task.doneAt,
      note: task.note,
    })),
    progress: {
      done: tasks.filter((task) => task.doneAt).length,
      total: tasks.length,
      percent: progressPercent(tasks),
    },
    updates: updates.map((update) => ({ id: update.id, note: update.note, createdAt: update.createdAt })),
    files: fileViews,
    changes: changes.map(changeView),
    completion: {
      requestedAt: job.completionRequestedAt,
      note: job.completionNote,
      confirmBy: job.confirmBy,
      completedAt: job.completedAt,
    },
    cancelled: job.cancelledAt
      ? { at: job.cancelledAt, by: job.cancelledBy, reason: job.cancelReason }
      : null,
    timeline: activity.map((item) => ({
      type: item.type,
      actor: item.actor,
      data: item.data,
      at: item.createdAt,
    })),
    actions: nextActions(job, party, latest, openChange),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

const person = (
  user: { id: string; fullName: string; email: string; phone: string | null } | null,
  id: string,
) =>
  user
    ? { id, name: user.fullName, email: user.email, phone: user.phone }
    : { id, name: null, email: null, phone: null };

// One row in the admin booking list, with both people named.
export async function toAdminJobRow(ctx: JobsContext, job: Job) {
  const [customer, provider, escrowKobo] = await Promise.all([
    ctx.identity.getUser(job.customerId),
    ctx.identity.getUser(job.providerId),
    ctx.payments.escrowBalance(job.id),
  ]);
  return {
    id: job.id,
    reference: shortRef('JB', job.id),
    status: job.status,
    title: job.title,
    customer: person(customer, job.customerId),
    provider: person(provider, job.providerId),
    agreedTotalKobo: job.agreedTotalKobo,
    escrowKobo,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

// The whole booking for an admin: the exact address, both people, every payment, and the timeline. It is the
// customer's view with the customer-only parts taken out.
export async function toAdminJobView(ctx: JobsContext, job: Job) {
  const [view, row, payments] = await Promise.all([
    toJobView(ctx, job, 'customer'),
    toAdminJobRow(ctx, job),
    ctx.payments.listForJob(job.id),
  ]);
  const { you: _you, actions: _actions, ...rest } = view;
  const { payment: _payment, ...money } = view.money;
  return {
    ...rest,
    customer: row.customer,
    provider: { ...row.provider, card: 'provider' in view ? view.provider : null },
    visit: { ...view.visit, proposals: view.visit.proposals.map(({ mine: _mine, ...proposal }) => proposal) },
    money: { ...money, payments },
  };
}

export const toChangeView = changeView;
