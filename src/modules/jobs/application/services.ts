import type { DecisionLog } from '../../../shared/audit/index.js';
import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { DiscoveryApi } from '../../discovery/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { SubscriptionsApi } from '../../subscriptions/index.js';
import type { ProjectsApi } from '../../projects/index.js';
import { PrismaChangeRepository } from '../infrastructure/prisma-change-repository.js';
import { PrismaEarlyPayoutRepository } from '../infrastructure/prisma-early-payout-repository.js';
import { PrismaJobNoteRepository } from '../infrastructure/prisma-job-note-repository.js';
import { PrismaJobRepository } from '../infrastructure/prisma-job-repository.js';
import { PrismaQuoteRepository } from '../infrastructure/prisma-quote-repository.js';
import { PrismaVisitRepository } from '../infrastructure/prisma-visit-repository.js';
import { PrismaWorkRepository } from '../infrastructure/prisma-work-repository.js';
import { BookingAdminService } from './booking-admin-service.js';
import { ChangeService } from './change-service.js';
import { DashboardService } from './dashboard-service.js';
import { EarlyPayoutService } from './early-payout-service.js';
import { JobSteps, type JobsContext } from './context.js';
import { JobService } from './job-service.js';
import { PlanService } from './plan-service.js';
import { QuoteService } from './quote-service.js';
import { VisitService } from './visit-service.js';
import { WorkService } from './work-service.js';

export interface JobsDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  identity: IdentityApi;
  catalog: CatalogApi;
  discovery: DiscoveryApi;
  projects: ProjectsApi;
  payments: PaymentsApi;
  subscriptions: SubscriptionsApi;
  decisions: DecisionLog;
}

export interface JobsServices {
  context: JobsContext;
  jobs: JobService;
  quotes: QuoteService;
  visits: VisitService;
  plans: PlanService;
  work: WorkService;
  changes: ChangeService;
  dashboard: DashboardService;
  earlyPayouts: EarlyPayoutService;
  bookings: BookingAdminService;
}

export function createJobsServices(deps: JobsDependencies): JobsServices {
  const context: JobsContext = {
    ...deps,
    jobs: new PrismaJobRepository(deps.db),
    quotes: new PrismaQuoteRepository(deps.db),
    visits: new PrismaVisitRepository(deps.db),
    work: new PrismaWorkRepository(deps.db),
    changes: new PrismaChangeRepository(deps.db),
    earlyPayouts: new PrismaEarlyPayoutRepository(deps.db),
    notes: new PrismaJobNoteRepository(deps.db, deps.crypto.cipher),
  };
  const steps = new JobSteps(context);
  return {
    context,
    jobs: new JobService(context, steps),
    quotes: new QuoteService(context, steps),
    visits: new VisitService(context, steps),
    plans: new PlanService(context, steps),
    work: new WorkService(context, steps),
    changes: new ChangeService(context, steps),
    dashboard: new DashboardService(context),
    earlyPayouts: new EarlyPayoutService(context, steps),
    bookings: new BookingAdminService(context, steps),
  };
}
