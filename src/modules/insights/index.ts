import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { ReportService, type ReportServiceDeps } from './application/report-service.js';
import { insightRoutes } from './http/routes.js';

export interface InsightsModule {
  routes: RouteMount[];
}

// Reports for businesses, built from what the other modules already know. It keeps no data of its own.
export function createInsightsModule(deps: ReportServiceDeps & { guards: AuthGuards }): InsightsModule {
  const reports = new ReportService(deps);
  return { routes: [{ path: '/insights/me', router: insightRoutes(reports, deps.guards) }] };
}
