import type { StoredBytes as Bytes } from '../../../shared/crypto/index.js';
import type { AdminRole, PageCursor } from '../../../shared/kernel/index.js';
import type { Email } from './email.js';
import type { PhoneNumber } from './phone-number.js';
import type { Role } from './roles.js';
import type { User } from './user.js';

export interface UserListFilter {
  role?: Role;
  status?: User['status'];
  restricted?: boolean;
  // Only admins holding this admin role.
  adminRole?: AdminRole;
  before?: PageCursor;
  limit: number;
}

export interface UserRepository {
  findById(id: string): Promise<User | null>;
  // Accounts for the admin list, newest first, optionally of one role or status, or only restricted ones.
  list(filter: UserListFilter): Promise<User[]>;
  // Suspended accounts whose end date has passed.
  suspensionsEnded(now: Date): Promise<User[]>;
  // How many active accounts hold each role.
  countByRole(): Promise<Map<Role, number>>;
  findByEmail(email: Email): Promise<User | null>;
  findOtherVerifiedByPhone(phone: PhoneNumber, excludeUserId: string): Promise<boolean>;
  create(user: User): Promise<void>;
  save(user: User): Promise<void>;
  addRole(userId: string, role: Role): Promise<void>;
  removeRole(userId: string, role: Role): Promise<void>;
  // Deletes the account. Its sessions, codes, roles and other identity rows go with it.
  delete(userId: string): Promise<void>;
}

export interface SessionRecord {
  id: string;
  userId: string;
  familyId: string;
  activeRole: Role | null;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  rotatedAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date;
  userStatus: string;
  userRestricted: boolean;
  userAdminRoles: AdminRole[];
}

// A sign-in, for admin's view of an account's activity.
export interface SignIn {
  at: Date;
  ip: string;
  userAgent: string;
  revokedAt: Date | null;
}

export interface NewSession {
  id: string;
  userId: string;
  familyId: string;
  activeRole: Role | null;
  accessTokenHash: Bytes;
  refreshTokenHash: Bytes;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  ip: string;
  userAgent: string;
  deviceHash: Bytes | null;
}

export interface SessionRepository {
  create(session: NewSession): Promise<void>;
  findByAccessHash(hash: Bytes): Promise<SessionRecord | null>;
  findByRefreshHash(hash: Bytes): Promise<SessionRecord | null>;
  markRotated(id: string, at: Date): Promise<boolean>;
  touch(id: string, at: Date): Promise<void>;
  setActiveRole(id: string, role: Role): Promise<void>;
  revoke(id: string, reason: string, at: Date): Promise<void>;
  revokeFamily(familyId: string, reason: string, at: Date): Promise<void>;
  revokeAllForUser(userId: string, reason: string, at: Date, keepFamilyId?: string): Promise<void>;
  // The account's latest sign-ins, newest first.
  recentSignIns(userId: string, limit: number): Promise<SignIn[]>;
  // Non-admin accounts that signed in from the same device since `window`, one group per device, for
  // devices used since `changedSince`.
  sharedDevices(changedSince: Date, window: Date): Promise<{ key: string; userIds: string[] }[]>;
}

export interface AdminNote {
  id: string;
  userId: string;
  authorId: string;
  body: string;
  createdAt: Date;
}

export interface AdminNoteRepository {
  add(note: AdminNote): Promise<void>;
  // Newest first.
  list(userId: string, limit: number): Promise<AdminNote[]>;
}

export type CodePurpose = 'email_verification' | 'phone_verification' | 'password_setup';

export interface VerificationCodeRecord {
  id: string;
  codeHash: Bytes;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface VerificationCodeRepository {
  create(input: {
    id: string;
    userId: string;
    purpose: CodePurpose;
    codeHash: Bytes;
    expiresAt: Date;
    createdAt: Date;
  }): Promise<void>;
  latest(userId: string, purpose: CodePurpose): Promise<VerificationCodeRecord | null>;
  countSince(userId: string, purpose: CodePurpose, since: Date): Promise<number>;
  incrementAttempts(id: string): Promise<number>;
  consume(id: string, at: Date): Promise<boolean>;
  consumeAll(userId: string, purpose: CodePurpose, at: Date): Promise<void>;
}

export interface PasswordResetRecord {
  id: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface PasswordResetRepository {
  create(input: {
    id: string;
    userId: string;
    tokenHash: Bytes;
    expiresAt: Date;
    createdAt: Date;
  }): Promise<void>;
  findByHash(hash: Bytes): Promise<PasswordResetRecord | null>;
  latestForUser(userId: string): Promise<PasswordResetRecord | null>;
  markUsed(id: string, at: Date): Promise<boolean>;
  invalidateForUser(userId: string, at: Date): Promise<void>;
}

export interface PasswordHistoryRepository {
  add(userId: string, hash: string, at: Date): Promise<void>;
  recent(userId: string, limit: number): Promise<string[]>;
}

export interface LoginChallengeRecord {
  id: string;
  userId: string;
  activeRole: Role | null;
  deviceHash: Bytes | null;
  codeHash: Bytes | null;
  codeSentAt: Date | null;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface LoginChallengeRepository {
  create(input: {
    id: string;
    userId: string;
    tokenHash: Bytes;
    activeRole: Role | null;
    deviceHash: Bytes | null;
    expiresAt: Date;
  }): Promise<void>;
  findByHash(hash: Bytes): Promise<LoginChallengeRecord | null>;
  setCode(id: string, codeHash: Bytes, sentAt: Date): Promise<void>;
  incrementAttempts(id: string): Promise<number>;
  consume(id: string, at: Date): Promise<boolean>;
}

export interface TwoStepSettings {
  smsEnabled: boolean;
  totpEnabled: boolean;
  totpSecret: string | null;
  totpLastStep: number | null;
  securityQuestion: string | null;
  securityAnswerHash: string | null;
  loginAlerts: boolean;
}

export interface TwoStepRepository {
  get(userId: string): Promise<TwoStepSettings>;
  update(userId: string, changes: Partial<TwoStepSettings>): Promise<void>;
  // Saves the authenticator time step only if it is newer than the last one, so the same code can't be used
  // twice.
  claimTotpStep(userId: string, step: number): Promise<boolean>;
}

export interface DeviceRepository {
  find(userId: string, deviceHash: Bytes): Promise<{ id: string; trustedUntil: Date | null } | null>;
  countForUser(userId: string): Promise<number>;
  record(input: {
    id: string;
    userId: string;
    deviceHash: Bytes;
    userAgent: string;
    at: Date;
  }): Promise<void>;
  trust(userId: string, deviceHash: Bytes, until: Date): Promise<void>;
  revokeTrust(userId: string): Promise<void>;
}

export interface OAuthRepository {
  findUserId(provider: string, subject: string): Promise<string | null>;
  link(input: { id: string; userId: string; provider: string; subject: string }): Promise<void>;
  createPending(input: {
    id: string;
    tokenHash: Bytes;
    provider: string;
    subject: string;
    email: Email;
    fullName: string;
    expiresAt: Date;
  }): Promise<void>;
  findPending(tokenHash: Bytes): Promise<{
    id: string;
    provider: string;
    subject: string;
    email: Email;
    fullName: string;
    expiresAt: Date;
  } | null>;
  deletePending(id: string): Promise<void>;
}

export type LegalDocumentKind =
  'terms_of_service' | 'privacy_policy' | 'escrow_payments' | 'community_guidelines';

export interface LegalDocument {
  id: string;
  kind: LegalDocumentKind;
  version: number;
  title: string;
  summary: string;
  url: string;
  required: boolean;
}

export const LEGAL_DOCUMENT_KINDS: LegalDocumentKind[] = [
  'terms_of_service',
  'privacy_policy',
  'escrow_payments',
  'community_guidelines',
];

export interface LegalDocumentText extends LegalDocument {
  body: string | null;
  publishedAt: Date;
}

export interface LegalRepository {
  currentDocuments(): Promise<LegalDocument[]>;
  findText(documentId: string): Promise<LegalDocumentText | null>;
  latestOf(kind: LegalDocumentKind): Promise<LegalDocumentText | null>;
  publish(document: Omit<LegalDocumentText, 'id'> & { id: string }): Promise<LegalDocumentText>;
  recordView(userId: string, documentId: string, at: Date): Promise<void>;
  viewedDocumentIds(userId: string): Promise<Set<string>>;
  acceptedDocumentIds(userId: string): Promise<Set<string>>;
  createAcceptance(input: {
    id: string;
    userId: string;
    documentId: string;
    acceptedAt: Date;
    ip: string;
    userAgent: string;
    record: Record<string, unknown>;
    signature: Bytes;
    signatureKeyId: string;
    signatureAlgorithm: string;
  }): Promise<void>;
  findAcceptance(
    userId: string,
    documentId: string,
  ): Promise<{ record: unknown; signature: Bytes; signatureKeyId: string } | null>;
}

export type SupportTopic = 'cannot_log_in' | 'no_verification_code' | 'account_locked' | 'something_else';

export interface SupportRepository {
  create(input: {
    id: string;
    userId: string | null;
    email: Email;
    topic: SupportTopic;
    body: string;
  }): Promise<void>;
}
