import { ACTIVE_STATUSES, PAID_STATUSES, type Job, type Party } from '../domain/job.js';
import type { ChangeRequest } from '../domain/work.js';
import type { JobsContext } from './context.js';
import { toJobSummary } from './views.js';

// The one thing a side has to do next on a job, or null when it's the other side's turn.
export function nextStep(
  job: Job,
  party: Party,
  pendingProposer: Party | undefined,
  change: ChangeRequest | undefined,
): string | null {
  const customer = party === 'customer';
  const visitToAnswer = pendingProposer !== undefined && pendingProposer !== party;
  switch (job.status) {
    case 'quoting':
      return customer ? null : 'send_quote';
    case 'quoted':
    case 'revised_quoted':
      return customer ? 'review_quote' : null;
    case 'awaiting_payment':
      return customer ? 'pay' : null;
    case 'awaiting_top_up':
      return customer ? 'pay_top_up' : null;
    case 'scheduling':
      return visitToAnswer ? 'answer_visit_time' : pendingProposer ? null : 'suggest_visit_time';
    case 'visit_booked':
      return customer ? null : 'check_in';
    case 'visited':
      return customer ? null : 'send_revised_quote';
    case 'ready':
      return customer ? null : 'start_work';
    case 'in_progress':
      if (change?.status === 'awaiting_price') return customer ? null : 'price_change';
      if (change?.status === 'awaiting_customer') return customer ? 'answer_change' : null;
      return customer ? null : 'finish_work';
    case 'awaiting_confirmation':
      return customer ? 'confirm_completion' : null;
    default:
      return null;
  }
}

const startOfLagosMonth = (now: Date) => {
  const lagos = new Date(now.getTime() + 60 * 60 * 1000);
  return new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), 1) - 60 * 60 * 1000);
};

// The home screens: what needs doing, what's coming up and where the money is.
export class DashboardService {
  constructor(private readonly ctx: JobsContext) {}

  async forUser(userId: string, party: 'customer' | 'provider') {
    const { jobs, quotes, work, visits, changes, clock } = this.ctx;
    const active = await jobs.list({
      customerId: party === 'customer' ? userId : undefined,
      providerId: party === 'provider' ? userId : undefined,
      statuses: ACTIVE_STATUSES,
    });
    const ids = active.map((job) => job.id);
    const [latest, tasks, proposers, open] = await Promise.all([
      quotes.latest(ids),
      work.taskCounts(ids),
      visits.pendingProposers(ids),
      changes.openFor(ids),
    ]);
    const summary = (job: Job) => toJobSummary(this.ctx, job, party, latest.get(job.id), tasks.get(job.id));

    const todo = active.flatMap((job) => {
      const step = nextStep(job, party, proposers.get(job.id), open.get(job.id));
      return step ? [{ job, step }] : [];
    });
    const now = clock.now();
    const visitsAhead = active
      .filter((job) => job.status === 'visit_booked' && job.visitStartsAt && job.visitStartsAt >= now)
      .sort((a, b) => a.visitStartsAt!.getTime() - b.visitStartsAt!.getTime());

    const base = {
      activeJobs: active.length,
      needsAction: await Promise.all(
        todo.map(async ({ job, step }) => ({ ...(await summary(job)), nextStep: step })),
      ),
      upcomingVisits: await Promise.all(visitsAhead.slice(0, 5).map(summary)),
      recent: await Promise.all(active.slice(0, 5).map(summary)),
    };

    if (party === 'customer') {
      const paid = active.filter((job) => PAID_STATUSES.includes(job.status));
      const held = await Promise.all(paid.map((job) => this.ctx.payments.escrowBalance(job.id)));
      return { ...base, escrowHeldKobo: held.reduce((total, amount) => total + amount, 0) };
    }

    const [pendingRequests, month, [card]] = await Promise.all([
      this.ctx.projects.pendingRequests(userId),
      this.ctx.payments.earnings(userId, startOfLagosMonth(now)),
      this.ctx.discovery.cards([userId], null),
    ]);
    return {
      ...base,
      pendingRequests,
      earnings: {
        thisMonthKobo: month.earnedKobo,
        availableKobo: month.availableKobo,
        inTransitKobo: month.inTransitKobo,
      },
      reputation: {
        rating: card?.rating ?? 0,
        reviewCount: card?.reviewCount ?? 0,
        completedJobs: card?.completedJobs ?? 0,
      },
    };
  }
}
