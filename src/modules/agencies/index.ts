import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createAgenciesServices, type AgenciesDependencies } from './application/services.js';
import { financeRoutes } from './http/finance-routes.js';
import { agencyJobRoutes, staffJobRoutes } from './http/job-routes.js';
import { agencyRoutes, inviteRoutes } from './http/routes.js';
import './domain/events.js';

export { STAFF_ID_UPLOAD } from './application/joining-service.js';

export interface AgenciesModule {
  routes: RouteMount[];
  // Expires assignments staff didn't answer in time.
  sweep(): Promise<void>;
}

export function createAgenciesModule(deps: AgenciesDependencies & { guards: AuthGuards }): AgenciesModule {
  const services = createAgenciesServices(deps);
  return {
    sweep: () => services.assigning.sweep(),
    routes: [
      { path: '/agency/me/jobs', router: staffJobRoutes(services, deps.guards) },
      { path: '/agency/jobs', router: agencyJobRoutes(services, deps.guards, deps.uploads) },
      { path: '/agency/finance', router: financeRoutes(services, deps.guards) },
      { path: '/agency', router: agencyRoutes(services, deps.guards) },
      { path: '/agency-invites', router: inviteRoutes(services, deps.guards, deps.rateLimiter) },
    ],
  };
}
