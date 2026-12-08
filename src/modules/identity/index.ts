import type { RouteMount } from '../../container.js';
import { createIdentityServices, type IdentityDependencies } from './application/services.js';
import { NotFoundError } from '../../shared/kernel/index.js';
import { createAuthGuards, type AuthGuards } from './http/guards.js';
import { authRoutes, legalRoutes, supportRoutes } from './http/routes.js';
import './domain/events.js';

export type { AuthGuards } from './http/guards.js';
export type { GoogleIdentity, GoogleIdTokenVerifier } from './application/ports.js';
export { GoogleAuthLibraryVerifier } from './infrastructure/google-id-token-verifier.js';
export { grantAdmin, type AdminGrantResult } from './infrastructure/admin-grant.js';

export interface UserSummary {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  phoneVerified: boolean;
  roles: string[];
  createdAt: Date;
}

export interface SecuritySummary {
  twoStepEnabled: boolean;
  smsEnabled: boolean;
  authenticatorAppEnabled: boolean;
  securityQuestionSet: boolean;
  loginAlerts: boolean;
}

// What other modules can ask the identity module for.
export interface IdentityApi {
  getUser(userId: string): Promise<UserSummary | null>;
  hasAcceptedRequiredTerms(userId: string): Promise<boolean>;
  renameUser(userId: string, fullName: string): Promise<void>;
  getSecuritySummary(userId: string): Promise<SecuritySummary>;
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
    async renameUser(userId, fullName) {
      const user = await services.users.findById(userId);
      if (!user) throw new NotFoundError('Account');
      user.rename(fullName);
      await services.users.save(user);
    },
    async getSecuritySummary(userId) {
      const view = await services.twoStep.view(userId);
      return {
        twoStepEnabled: view.sms.enabled || view.authenticatorApp.enabled,
        smsEnabled: view.sms.enabled,
        authenticatorAppEnabled: view.authenticatorApp.enabled,
        securityQuestionSet: view.securityQuestion.set,
        loginAlerts: view.loginAlerts,
      };
    },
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
