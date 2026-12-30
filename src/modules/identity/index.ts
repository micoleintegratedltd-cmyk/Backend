import type { RouteMount } from '../../container.js';
import { createIdentityServices, type IdentityDependencies } from './application/services.js';
import { NotFoundError, type AuthContext, type Role } from '../../shared/kernel/index.js';
import { Email } from './domain/email.js';
import type { User } from './domain/user.js';
import { createAuthGuards, type AuthGuards } from './http/guards.js';
import { adminLegalRoutes, authRoutes, legalRoutes, supportRoutes } from './http/routes.js';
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
  roles: Role[];
  status: 'pending_verification' | 'active' | 'suspended' | 'deleted';
  emailVerified: boolean;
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
  // Checks an access token the way the API's guard does, for connections that aren't normal requests.
  authenticate(accessToken: string): Promise<AuthContext | null>;
  hasAcceptedRequiredTerms(userId: string): Promise<boolean>;
  renameUser(userId: string, fullName: string): Promise<void>;
  getSecuritySummary(userId: string): Promise<SecuritySummary>;
  // For admins: finding an account and changing its admin role or status, or deleting it.
  findUserByEmail(email: string): Promise<UserSummary | null>;
  // For admin: accounts newest first, optionally of one role or status, and how many hold each role.
  listUsers(filter: { role?: Role; status?: UserSummary['status']; limit: number }): Promise<UserSummary[]>;
  countUsersByRole(): Promise<Map<Role, number>>;
  setAdmin(userId: string, admin: boolean): Promise<void>;
  setFieldVerifier(userId: string, officer: boolean): Promise<void>;
  // Gives or takes away the agency staff role. Taking it away signs the person out.
  setAgencyStaff(userId: string, staff: boolean): Promise<void>;
  setSuspended(userId: string, suspended: boolean): Promise<void>;
  deleteUser(userId: string): Promise<void>;
}

export interface IdentityModule {
  routes: RouteMount[];
  guards: AuthGuards;
  api: IdentityApi;
}

const toSummary = (user: User | null): UserSummary | null =>
  user && {
    id: user.id,
    fullName: user.fullName,
    email: user.email.value,
    phone: user.phone?.value ?? null,
    phoneVerified: user.isPhoneVerified,
    roles: [...user.roles],
    status: user.status,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt,
  };

export function createIdentityModule(deps: IdentityDependencies): IdentityModule {
  const services = createIdentityServices(deps);
  const guards = createAuthGuards(services.sessions);

  const api: IdentityApi = {
    getUser: async (userId) => toSummary(await services.users.findById(userId)),
    authenticate: (accessToken) => services.sessions.authenticate(accessToken),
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
    findUserByEmail: async (email) => toSummary(await services.users.findByEmail(Email.parse(email))),
    listUsers: async (filter) =>
      (await services.users.list(filter)).flatMap((user) => {
        const summary = toSummary(user);
        return summary ? [summary] : [];
      }),
    countUsersByRole: () => services.users.countByRole(),
    setAdmin: (userId, admin) => services.accountAdmin.setAdmin(userId, admin),
    setFieldVerifier: (userId, officer) => services.accountAdmin.setFieldVerifier(userId, officer),
    setAgencyStaff: (userId, staff) => services.accountAdmin.setAgencyStaff(userId, staff),
    setSuspended: (userId, suspended) => services.accountAdmin.setSuspended(userId, suspended),
    deleteUser: (userId) => services.accountAdmin.delete(userId),
  };

  return {
    guards,
    api,
    routes: [
      { path: '/auth', router: authRoutes(services, guards, deps.rateLimiter) },
      { path: '/legal', router: legalRoutes(services, guards) },
      { path: '/admin/legal', router: adminLegalRoutes(services, guards) },
      { path: '/support', router: supportRoutes(services, guards, deps.rateLimiter) },
    ],
  };
}
