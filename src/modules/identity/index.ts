import type { RouteMount } from '../../container.js';
import { createIdentityServices, type IdentityDependencies } from './application/services.js';
import { createAuthGuards, type AuthGuards } from './http/guards.js';
import { authRoutes, legalRoutes, supportRoutes } from './http/routes.js';
import './domain/events.js';

export type { AuthGuards } from './http/guards.js';
export type { GoogleIdentity, GoogleIdTokenVerifier } from './application/ports.js';
export { GoogleAuthLibraryVerifier } from './infrastructure/google-id-token-verifier.js';

export interface UserSummary {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  phoneVerified: boolean;
  roles: string[];
  createdAt: Date;
}

/** What other modules may ask of identity. */
export interface IdentityApi {
  getUser(userId: string): Promise<UserSummary | null>;
  hasAcceptedRequiredTerms(userId: string): Promise<boolean>;
}

export interface IdentityModule {
  routes: RouteMount[];
  guards: AuthGuards;
  api: IdentityApi;
}

export function createIdentityModule(deps: IdentityDependencies): IdentityModule {
  const services = createIdentityServices(deps);
  const guards = createAuthGuards(services.sessions);

  const api: IdentityApi = {
    async getUser(userId) {
      const user = await services.users.findById(userId);
      if (!user) return null;
      return {
        id: user.id,
        fullName: user.fullName,
        email: user.email.value,
        phone: user.phone?.value ?? null,
        phoneVerified: user.isPhoneVerified,
        roles: [...user.roles],
        createdAt: user.createdAt,
      };
    },
    hasAcceptedRequiredTerms: (userId) => services.legal.hasAcceptedRequired(userId),
  };

  return {
    guards,
    api,
    routes: [
      { path: '/auth', router: authRoutes(services, guards, deps.rateLimiter) },
      { path: '/legal', router: legalRoutes(services, guards) },
      { path: '/support', router: supportRoutes(services, guards, deps.rateLimiter) },
    ],
  };
}
