import type { RouteMount } from '../../container.js';
import type { DecisionLog } from '../../shared/audit/index.js';
import type { AuthGuards } from '../identity/index.js';
import { decisionRoutes } from './http/routes.js';

export interface AuditModule {
  routes: RouteMount[];
}

export function createAuditModule(deps: { decisions: DecisionLog; guards: AuthGuards }): AuditModule {
  return { routes: [{ path: '/admin/decisions', router: decisionRoutes(deps.decisions, deps.guards) }] };
}
