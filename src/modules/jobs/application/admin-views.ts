import { shortRef } from '../../../shared/kernel/index.js';
import { isPaused, type Job } from '../domain/job.js';
import type { JobsContext } from './context.js';
import { toJobView } from './views.js';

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
    escalated: job.escalatedAt !== null,
    paused: isPaused(job),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

// The whole booking for an admin: the exact address, both people, every payment, and the timeline. It is the
// customer's view with the customer-only parts taken out.
export async function toAdminJobView(ctx: JobsContext, job: Job) {
  const [view, row, payments, escalatedBy, pausedBy] = await Promise.all([
    toJobView(ctx, job, 'customer'),
    toAdminJobRow(ctx, job),
    ctx.payments.listForJob(job.id),
    job.escalatedBy ? ctx.identity.getUser(job.escalatedBy) : null,
    job.pausedBy ? ctx.identity.getUser(job.pausedBy) : null,
  ]);
  const { you: _you, actions: _actions, paused: _paused, ...rest } = view;
  const { payment: _payment, ...money } = view.money;
  return {
    ...rest,
    customer: row.customer,
    provider: { ...row.provider, card: 'provider' in view ? view.provider : null },
    visit: { ...view.visit, proposals: view.visit.proposals.map(({ mine: _mine, ...proposal }) => proposal) },
    money: { ...money, payments },
    escalation: job.escalatedAt
      ? {
          at: job.escalatedAt,
          by: { id: job.escalatedBy, name: escalatedBy?.fullName ?? null },
          reason: job.escalationReason,
        }
      : null,
    paused: isPaused(job)
      ? {
          at: job.pausedAt,
          by: { id: job.pausedBy, name: pausedBy?.fullName ?? null },
          reason: job.pauseReason,
        }
      : null,
  };
}
