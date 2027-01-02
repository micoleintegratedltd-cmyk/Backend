import type { RouteMount } from '../../container.js';
import type { DecisionLog } from '../../shared/audit/index.js';
import type { AuditSigner } from '../../shared/crypto/index.js';
import type { Database } from '../../shared/database/index.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Uploads } from '../../shared/storage/index.js';
import type { AgenciesApi } from '../agencies/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import type { JobsApi } from '../jobs/index.js';
import { CaseAdminService } from './application/case-admin-service.js';
import { CaseService } from './application/case-service.js';
import { ReportActionService } from './application/report-action-service.js';
import { adminCaseRoutes, caseRoutes } from './http/routes.js';
import { PrismaCaseRepository } from './infrastructure/prisma-case-repository.js';
import './domain/events.js';

export { CASE_UPLOAD } from './application/case-service.js';

export interface DisputesApi {
  // Disputes and extra-money reports not yet closed where the user is the customer or the provider.
  openCountFor(userId: string): Promise<number>;
}

export interface DisputesModule {
  routes: RouteMount[];
  api: DisputesApi;
  // Hands disputes to AskMico once the artisan's time to respond has run out. Runs on a timer.
  sweep(): Promise<void>;
}

export function createDisputesModule(deps: {
  db: Database;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  signer: AuditSigner;
  guards: AuthGuards;
  jobs: JobsApi;
  identity: IdentityApi;
  agencies: AgenciesApi;
  decisions: DecisionLog;
}): DisputesModule {
  const cases = new PrismaCaseRepository(deps.db);
  const service = new CaseService({ ...deps, cases });
  const actions = new ReportActionService({ ...deps, cases });
  const admin = new CaseAdminService({ ...deps, cases, actions });
  const views = {
    cases,
    uploads: deps.uploads,
    identity: deps.identity,
    agencies: deps.agencies,
    jobs: deps.jobs,
  };
  return {
    api: { openCountFor: (userId) => cases.openCountFor(userId) },
    sweep: () => service.sweep(),
    routes: [
      {
        path: '/disputes',
        router: caseRoutes({ service, cases, uploads: deps.uploads, guards: deps.guards }),
      },
      { path: '/admin/disputes', router: adminCaseRoutes({ admin, actions, views, guards: deps.guards }) },
    ],
  };
}
