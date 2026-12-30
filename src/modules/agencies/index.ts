import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createAgenciesServices, type AgenciesDependencies } from './application/services.js';
import { financeRoutes } from './http/finance-routes.js';
import { agencyJobRoutes, staffJobRoutes } from './http/job-routes.js';
import { agencyRoutes, inviteRoutes } from './http/routes.js';
import './domain/events.js';

export { STAFF_ID_UPLOAD } from './application/joining-service.js';

// What other modules can ask the agencies module.
export interface AgenciesApi {
  // Staff who can talk to the customer in the chat about this project: on the job and allowed to work on it.
  chatStaff(projectId: string, ownerId: string): Promise<{ userId: string; firstName: string }[]>;
  // The projects whose chats this staff member can join, and the agency that owns each one.
  staffChats(userId: string): Promise<{ projectId: string; ownerId: string }[]>;
  // One of the agency's staff, removed ones included, or null if they aren't on this agency's staff.
  staffMember(
    agencyId: string,
    staffId: string,
  ): Promise<{ id: string; userId: string | null; fullName: string } | null>;
}

export interface AgenciesModule {
  api: AgenciesApi;
  routes: RouteMount[];
  // Expires assignments staff didn't answer in time.
  sweep(): Promise<void>;
}

export function createAgenciesModule(deps: AgenciesDependencies & { guards: AuthGuards }): AgenciesModule {
  const services = createAgenciesServices(deps);
  return {
    api: {
      chatStaff: (projectId, ownerId) => services.chatStaff.forProject(projectId, ownerId),
      staffChats: (userId) => services.chatStaff.projectsFor(userId),
      staffMember: async (agencyId, staffId) => {
        const member = await services.staffRepo.find(agencyId, staffId);
        return member ? { id: member.id, userId: member.userId, fullName: member.fullName } : null;
      },
    },
    sweep: () => services.assigning.sweep(),
    routes: [
      { path: '/agency/me/jobs', router: staffJobRoutes(services, deps.guards, deps.uploads) },
      { path: '/agency/jobs', router: agencyJobRoutes(services, deps.guards, deps.uploads) },
      { path: '/agency/finance', router: financeRoutes(services, deps.guards) },
      { path: '/agency', router: agencyRoutes(services, deps.guards) },
      { path: '/agency-invites', router: inviteRoutes(services, deps.guards, deps.rateLimiter) },
    ],
  };
}
