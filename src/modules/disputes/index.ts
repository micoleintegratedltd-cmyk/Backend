import type { RouteMount } from '../../container.js';
import type { AuditSigner } from '../../shared/crypto/index.js';
import type { Database } from '../../shared/database/index.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Uploads } from '../../shared/storage/index.js';
import type { AuthGuards } from '../identity/index.js';
import type { JobsApi } from '../jobs/index.js';
import { CaseService } from './application/case-service.js';
import { adminCaseRoutes, caseRoutes } from './http/routes.js';
import { PrismaCaseRepository } from './infrastructure/prisma-case-repository.js';
import './domain/events.js';

export { CASE_UPLOAD } from './application/case-service.js';

export interface DisputesModule {
  routes: RouteMount[];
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
}): DisputesModule {
  const cases = new PrismaCaseRepository(deps.db);
  const service = new CaseService({ ...deps, cases });
  const routeDeps = { service, cases, uploads: deps.uploads, guards: deps.guards };
  return {
    sweep: () => service.sweep(),
    routes: [
      { path: '/disputes', router: caseRoutes(routeDeps) },
      { path: '/admin/disputes', router: adminCaseRoutes(routeDeps) },
    ],
  };
}
