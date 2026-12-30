import type { AdminRole } from '../../../shared/kernel/index.js';
import type { Email } from './email.js';
import type { PhoneNumber } from './phone-number.js';
import type { Role } from './roles.js';

export type UserStatus = 'pending_verification' | 'active' | 'suspended' | 'deleted';

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_SECONDS = 15 * 60;

export interface UserProps {
  id: string;
  fullName: string;
  email: Email;
  phone: PhoneNumber | null;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
  passwordHash: string | null;
  passwordChangedAt: Date | null;
  status: UserStatus;
  roles: Role[];
  failedLoginCount: number;
  lockedUntil: Date | null;
  marketingOptIn: boolean;
  suspendedUntil: Date | null;
  restrictedAt: Date | null;
  restrictionReason: string | null;
  adminRoles: AdminRole[];
  createdAt: Date;
}

// A user account: its status, password, email and phone, and lockout state.
export class User {
  private constructor(private props: UserProps) {}

  static register(input: {
    id: string;
    fullName: string;
    email: Email;
    phone: PhoneNumber | null;
    passwordHash: string | null;
    role: Role;
    emailVerified: boolean;
    now: Date;
  }): User {
    return new User({
      id: input.id,
      fullName: input.fullName.trim(),
      email: input.email,
      phone: input.phone,
      emailVerifiedAt: input.emailVerified ? input.now : null,
      phoneVerifiedAt: null,
      passwordHash: input.passwordHash,
      passwordChangedAt: input.passwordHash ? input.now : null,
      status: input.emailVerified ? 'active' : 'pending_verification',
      roles: [input.role],
      failedLoginCount: 0,
      lockedUntil: null,
      marketingOptIn: false,
      suspendedUntil: null,
      restrictedAt: null,
      restrictionReason: null,
      adminRoles: [],
      createdAt: input.now,
    });
  }

  static restore(props: UserProps): User {
    return new User({ ...props, roles: [...props.roles], adminRoles: [...props.adminRoles] });
  }

  get id() {
    return this.props.id;
  }
  get fullName() {
    return this.props.fullName;
  }
  get email() {
    return this.props.email;
  }
  get phone() {
    return this.props.phone;
  }
  get emailVerifiedAt() {
    return this.props.emailVerifiedAt;
  }
  get phoneVerifiedAt() {
    return this.props.phoneVerifiedAt;
  }
  get passwordHash() {
    return this.props.passwordHash;
  }
  get passwordChangedAt() {
    return this.props.passwordChangedAt;
  }
  get status() {
    return this.props.status;
  }
  get roles(): readonly Role[] {
    return this.props.roles;
  }
  get failedLoginCount() {
    return this.props.failedLoginCount;
  }
  get lockedUntil() {
    return this.props.lockedUntil;
  }
  get marketingOptIn() {
    return this.props.marketingOptIn;
  }
  get createdAt() {
    return this.props.createdAt;
  }
  get suspendedUntil() {
    return this.props.suspendedUntil;
  }
  get restrictedAt() {
    return this.props.restrictedAt;
  }
  get restrictionReason() {
    return this.props.restrictionReason;
  }
  get adminRoles(): readonly AdminRole[] {
    return this.props.adminRoles;
  }

  get isPhoneVerified(): boolean {
    return this.props.phone !== null && this.props.phoneVerifiedAt !== null;
  }

  hasRole(role: Role): boolean {
    return this.props.roles.includes(role);
  }

  rename(fullName: string): void {
    this.props.fullName = fullName.trim();
  }

  addRole(role: Role): void {
    if (!this.hasRole(role)) this.props.roles.push(role);
  }

  removeRole(role: Role): void {
    this.props.roles = this.props.roles.filter((held) => held !== role);
  }

  // Which parts of the admin side the account can use. An empty list goes with taking the admin role away.
  setAdminRoles(roles: readonly AdminRole[]): void {
    this.props.adminRoles = [...new Set(roles)];
  }

  // Stops the account from signing in, until the given time or until admin lifts it. Its sessions are ended
  // separately.
  suspend(until: Date | null = null): void {
    this.props.status = 'suspended';
    this.props.suspendedUntil = until;
  }

  // Lets a suspended account sign in again. One whose email was never verified goes back to waiting for that.
  reactivate(): void {
    this.props.status = this.props.emailVerifiedAt ? 'active' : 'pending_verification';
    this.props.suspendedUntil = null;
  }

  // A suspension with an end date that has passed.
  suspensionOver(now: Date): boolean {
    return (
      this.props.status === 'suspended' &&
      this.props.suspendedUntil !== null &&
      this.props.suspendedUntil <= now
    );
  }

  // Read-only until admin lifts it.
  restrict(reason: string, now: Date): void {
    this.props.restrictedAt = now;
    this.props.restrictionReason = reason;
  }

  unrestrict(): void {
    this.props.restrictedAt = null;
    this.props.restrictionReason = null;
  }

  isLocked(now: Date): boolean {
    return this.props.lockedUntil !== null && this.props.lockedUntil > now;
  }

  // Counts a wrong password. Five in a row locks the account for 15 minutes.
  recordFailedLogin(now: Date): void {
    this.props.failedLoginCount += 1;
    if (this.props.failedLoginCount >= MAX_FAILED_LOGINS) {
      this.props.lockedUntil = new Date(now.getTime() + LOCKOUT_SECONDS * 1000);
      this.props.failedLoginCount = 0;
    }
  }

  recordSuccessfulLogin(): void {
    this.props.failedLoginCount = 0;
    this.props.lockedUntil = null;
  }

  verifyEmail(now: Date): void {
    this.props.emailVerifiedAt ??= now;
    if (this.props.status === 'pending_verification') this.props.status = 'active';
  }

  changePassword(hash: string, now: Date): void {
    this.props.passwordHash = hash;
    this.props.passwordChangedAt = now;
    this.recordSuccessfulLogin();
  }

  // Saves a fresh hash of the same password, for example after we strengthen the hashing settings. It doesn't
  // count as a password change.
  upgradePasswordHash(hash: string): void {
    this.props.passwordHash = hash;
  }

  // Sets a new phone number. A different number has to be verified again.
  setPhone(phone: PhoneNumber): void {
    if (this.props.phone?.value !== phone.value) {
      this.props.phone = phone;
      this.props.phoneVerifiedAt = null;
    }
  }

  verifyPhone(now: Date): void {
    this.props.phoneVerifiedAt = now;
  }

  // Removes the password and an unconfirmed phone number from a sign-up whose email was never verified. Used
  // when the real owner of the email proves it another way, so whoever started that sign-up can't get in.
  dropUnprovenCredentials(): void {
    this.props.passwordHash = null;
    this.props.passwordChangedAt = null;
    if (!this.props.phoneVerifiedAt) this.props.phone = null;
  }

  setMarketingOptIn(optIn: boolean): void {
    this.props.marketingOptIn = optIn;
  }
}
