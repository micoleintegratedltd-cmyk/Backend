import type { RouteMount } from '../../container.js';
import type { DecisionLog } from '../../shared/audit/index.js';
import type { CryptoServices } from '../../shared/crypto/index.js';
import type { Database } from '../../shared/database/index.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import { TrustCaseService } from './application/case-service.js';
import { FraudSweep, type FraudSignalApis } from './application/fraud-sweep.js';
import { RelatedRecords, type RelatedApis } from './application/related-records.js';
import { ReportService, type ReportServiceDeps } from './application/report-service.js';
import { ReportTargets, type TargetApis } from './application/targets.js';
import { adminTrustRoutes, reportRoutes } from './http/routes.js';
import { PrismaTrustCaseRepository } from './infrastructure/prisma-trust-repository.js';
import './domain/events.js';

export interface TrustModule {
  routes: RouteMount[];
  // Raises fraud alerts. Runs on a timer.
  sweep(): Promise<void>;
}

// Reports from users, fraud alerts and the trust and safety team's queue.
export function createTrustModule(
  deps: TargetApis & {
    db: Database;
    crypto: CryptoServices;
    clock: Clock;
    events: EventBus;
    rateLimiter: ReportServiceDeps['rateLimiter'];
    decisions: DecisionLog;
    guards: AuthGuards;
    identity: IdentityApi;
    artisans: FraudSignalApis['artisans'];
    payments: FraudSignalApis['payments'] & RelatedApis['payments'];
    verification: FraudSignalApis['verification'];
    jobs: RelatedApis['jobs'];
    disputes: RelatedApis['disputes'];
  },
): TrustModule {
  const cases = new PrismaTrustCaseRepository(deps.db, deps.crypto.cipher);
  const targets = new ReportTargets(deps);
  const reports = new ReportService({ ...deps, cases, targets });
  const related = new RelatedRecords(deps);
  const service = new TrustCaseService({ ...deps, cases, targets, related });
  const fraud = new FraudSweep({ ...deps, cases });
  return {
    sweep: () => fraud.run(),
    routes: [
      { path: '/reports', router: reportRoutes(reports, deps.guards) },
      { path: '/admin/trust', router: adminTrustRoutes(service, { ...deps, targets }) },
    ],
  };
}
