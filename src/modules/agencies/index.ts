import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createAgenciesServices, type AgenciesDependencies } from './application/services.js';
import { agencyRoutes, inviteRoutes } from './http/routes.js';

export { STAFF_ID_UPLOAD } from './application/joining-service.js';

export interface AgenciesModule {
  routes: RouteMount[];
}

export function createAgenciesModule(deps: AgenciesDependencies & { guards: AuthGuards }): AgenciesModule {
  const services = createAgenciesServices(deps);
  return {
    routes: [
      { path: '/agency', router: agencyRoutes(services, deps.guards) },
      { path: '/agency-invites', router: inviteRoutes(services, deps.guards) },
    ],
  };
}
