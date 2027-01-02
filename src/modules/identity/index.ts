import type { RouteMount } from '../../container.js';
import { createIdentityServices, type IdentityDependencies } from './application/services.js';
import { NotFoundError, type AdminRole, type AuthContext, type Role } from '../../shared/kernel/index.js';
import { Email } from './domain/email.js';
import type { User } from './domain/user.js';
import type { AdminNote, SignIn, UserListFilter } from './domain/repositories.js';
import { createAuthGuards, type AuthGuards } from './http/guards.js';
import { adminLegalRoutes, authRoutes, legalRoutes, supportRoutes } from './http/routes.js';
import './domain/events.js';

export type { AuthGuards } from './http/guards.js';
export type { AdminNote, SignIn, UserListFilter } from './domain/repositories.js';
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
  // For admins: the parts of the admin side they can use.
  adminRoles: AdminRole[];
  status: 'pending_verification' | 'active' | 'suspended' | 'deleted';
  // When a suspension lifts itself, if it does.
  suspendedUntil: Date | null;
  // Read-only accounts: when and why.
  restriction: { since: Date; reason: string } | null;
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
  listUsers(filter: UserListFilter): Promise<UserSummary[]>;
  countUsersByRole(): Promise<Map<Role, number>>;
  // Makes the account an admin with these roles or changes its roles; null takes the admin role away.
  setAdmin(userId: string, roles: readonly AdminRole[] | null): Promise<void>;
  setFieldVerifier(userId: string, officer: boolean): Promise<void>;
  // Gives or takes away the agency staff role. Taking it away signs the person out.
  setAgencyStaff(userId: string, staff: boolean): Promise<void>;
  setSuspended(userId: string, suspended: boolean, until?: Date | null): Promise<void>;
  setRestricted(userId: string, reason: string | null): Promise<void>;
  addAdminNote(userId: string, authorId: string, body: string): Promise<AdminNote>;
  adminNotes(userId: string): Promise<AdminNote[]>;
  // The account's latest sign-ins, for admin.
  signIns(userId: string): Promise<SignIn[]>;
  // Non-admin accounts that signed in from the same device (sent as X-Device-Id) since `window`, for
  // devices used since `changedSince`.
  sharedDevices(changedSince: Date, window: Date): Promise<{ key: string; userIds: string[] }[]>;
  deleteUser(userId: string): Promise<void>;
}

export interface IdentityModule {
  routes: RouteMount[];
  guards: AuthGuards;
  api: IdentityApi;
  // Lifts suspensions whose end date has passed.
  sweep(): Promise<void>;
}

const toSummary = (user: User | null): UserSummary | null =>
  user && {
    id: user.id,
    fullName: user.fullName,
    email: user.email.value,
    phone: user.phone?.value ?? null,
    phoneVerified: user.isPhoneVerified,
    roles: [...user.roles],
    adminRoles: [...user.adminRoles],
    status: user.status,
    suspendedUntil: user.suspendedUntil,
    restriction:
      user.restrictedAt && user.restrictionReason
        ? { since: user.restrictedAt, reason: user.restrictionReason }
        : null,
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
    setAdmin: (userId, roles) => services.accountAdmin.setAdmin(userId, roles),
    setFieldVerifier: (userId, officer) => services.accountAdmin.setFieldVerifier(userId, officer),
    setAgencyStaff: (userId, staff) => services.accountAdmin.setAgencyStaff(userId, staff),
    setSuspended: (userId, suspended, until) => services.accountAdmin.setSuspended(userId, suspended, until),
    setRestricted: (userId, reason) => services.accountAdmin.setRestricted(userId, reason),
    addAdminNote: (userId, authorId, body) => services.accountAdmin.addNote(userId, authorId, body),
    adminNotes: (userId) => services.accountAdmin.notes(userId),
    signIns: (userId) => services.accountAdmin.signIns(userId),
    sharedDevices: (changedSince, window) => services.sessions.sharedDevices(changedSince, window),
    deleteUser: (userId) => services.accountAdmin.delete(userId),
  };

  return {
    guards,
    api,
    sweep: async () => {
      await services.accountAdmin.liftEndedSuspensions();
    },
    routes: [
      { path: '/auth', router: authRoutes(services, guards, deps.rateLimiter) },
      { path: '/legal', router: legalRoutes(services, guards) },
      { path: '/admin/legal', router: adminLegalRoutes(services, guards) },
      { path: '/support', router: supportRoutes(services, guards, deps.rateLimiter) },
    ],
  };
}
