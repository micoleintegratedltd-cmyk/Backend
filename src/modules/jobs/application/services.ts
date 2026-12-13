import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { DiscoveryApi } from '../../discovery/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { ProjectsApi } from '../../projects/index.js';
import {
  PrismaChangeRepository,
  PrismaJobRepository,
  PrismaQuoteRepository,
  PrismaVisitRepository,
  PrismaWorkRepository,
} from '../infrastructure/prisma-job-repositories.js';
import { ChangeService } from './change-service.js';
import { DashboardService } from './dashboard-service.js';
import { JobSteps, type JobsContext } from './context.js';
import { JobService } from './job-service.js';
import { QuoteService } from './quote-service.js';
import { VisitService } from './visit-service.js';
import { WorkService } from './work-service.js';

export interface JobsDependencies {
  db: Database;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  identity: IdentityApi;
  catalog: CatalogApi;
  discovery: DiscoveryApi;
  projects: ProjectsApi;
  payments: PaymentsApi;
  decisions: DecisionLog;
}

export interface JobsServices {
  context: JobsContext;
  jobs: JobService;
  quotes: QuoteService;
  visits: VisitService;
  work: WorkService;
  changes: ChangeService;
  dashboard: DashboardService;
}

export function createJobsServices(deps: JobsDependencies): JobsServices {
  const context: JobsContext = {
    ...deps,
    jobs: new PrismaJobRepository(deps.db),
    quotes: new PrismaQuoteRepository(deps.db),
    visits: new PrismaVisitRepository(deps.db),
    work: new PrismaWorkRepository(deps.db),
    changes: new PrismaChangeRepository(deps.db),
  };
  const steps = new JobSteps(context);
  return {
    context,
    jobs: new JobService(context, steps),
    quotes: new QuoteService(context, steps),
    visits: new VisitService(context, steps),
    work: new WorkService(context, steps),
    changes: new ChangeService(context, steps),
    dashboard: new DashboardService(context),
  };
}
