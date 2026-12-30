import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { UserAdminService, type UserAdminDependencies } from './application/user-admin-service.js';
import { adminRoleRoutes, adminUserRoutes } from './http/routes.js';

export interface UsersModule {
  routes: RouteMount[];
}

// Admin tools for people's accounts. The first admin is made a super admin with the accounts tool; after that,
// super admins make admins and give out their roles here.
export function createUsersModule(deps: UserAdminDependencies & { guards: AuthGuards }): UsersModule {
  const service = new UserAdminService(deps);
  return {
    routes: [
      { path: '/admin/users', router: adminUserRoutes(service, deps.guards) },
      { path: '/admin/roles', router: adminRoleRoutes(deps.guards) },
    ],
  };
}
