import type { Clock } from '../../../shared/kernel/index.js';
import type { DiscoveryApi } from '../../discovery/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { ProjectsApi } from '../../projects/index.js';
import type { SubscriptionsApi } from '../../subscriptions/index.js';
import { reportsNotOnPlan } from '../domain/errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReportServiceDeps {
  discovery: DiscoveryApi;
  projects: ProjectsApi;
  jobs: JobsApi;
  payments: PaymentsApi;
  subscriptions: SubscriptionsApi;
  clock: Clock;
}

// Whole percent, or null when there is nothing to divide by yet.
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part * 100) / whole) : null);

// How the business is doing over the last few days: from being seen in search, to leads, quotes, finished
// jobs and money. It comes with Business Premium and Business Plus.
export class ReportService {
  constructor(private readonly deps: ReportServiceDeps) {}

  async report(ownerId: string, days: number) {
    const { discovery, projects, jobs, payments, subscriptions, clock } = this.deps;
    if (!(await subscriptions.features(ownerId)).reports) throw reportsNotOnPlan();
    const since = new Date(clock.now().getTime() - days * DAY_MS);
    const [page, leads, work, earnings, [card]] = await Promise.all([
      discovery.pageStats(ownerId, days),
      projects.leadCounts(ownerId, since),
      jobs.providerStats(ownerId, since),
      payments.earnings(ownerId, since),
      discovery.cards([ownerId], null),
    ]);
    const received = leads.pending + leads.accepted + leads.declined + leads.withdrawn;
    return {
      days,
      from: page.from,
      to: page.to,
      page: {
        searchAppearances: page.appearances,
        views: page.views,
        viewRate: percent(page.views, page.appearances),
      },
      leads: {
        received,
        accepted: leads.accepted,
        declined: leads.declined,
        waiting: leads.pending,
        acceptRate: percent(leads.accepted, received),
      },
      quotes: {
        sent: work.quotesSent,
        won: work.quotesWon,
        winRate: percent(work.quotesWon, work.quotesSent),
      },
      jobsCompleted: work.jobsCompleted,
      earnings: {
        earnedKobo: earnings.earnedKobo,
        paidOutKobo: earnings.paidOutKobo,
        availableKobo: earnings.availableKobo,
      },
      rating: card ? { average: card.rating, reviews: card.reviewCount } : null,
    };
  }
}
