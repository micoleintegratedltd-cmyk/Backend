import { generateToken, hashToken, type PasswordHasher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import {
  addSeconds,
  AppError,
  BadRequestError,
  DomainRuleError,
  maskEmail,
  newId,
  type AuthContext,
  type Clock,
} from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import { Email } from '../domain/email.js';
import { invalidCredentials } from '../domain/errors.js';
import { assertPasswordPolicy, PASSWORD_HISTORY_DEPTH } from '../domain/password-policy.js';
import type {
  PasswordHistoryRepository,
  PasswordResetRecord,
  PasswordResetRepository,
  UserRepository,
} from '../domain/repositories.js';
import type { User } from '../domain/user.js';
import type { DeviceService } from './device-service.js';
import { passwordChangedEmail, passwordResetEmail, passwordSetupCodeEmail } from './emails.js';
import { IDENTITY_POLICY } from './policies.js';
import type { SessionService } from './session-service.js';
import type { VerificationCodes } from './verification-codes.js';

const RESET_PREFIX = 'amk_pr';
const linkInvalid = () =>
  new BadRequestError('reset_link_invalid', 'This reset link is not valid. Request a new one.');
const linkExpired = () =>
  new AppError(
    410,
    'reset_link_expired',
    'This link has expired. Reset links work once and only for 30 minutes.',
  );

// Forgot password and change password.
const passwordAlreadySet = () =>
  new DomainRuleError('password_already_set', 'This account already has a password. Change it instead.');

export class PasswordService {
  constructor(
    private readonly deps: {
      db: Database;
      users: UserRepository;
      resets: PasswordResetRepository;
      history: PasswordHistoryRepository;
      sessions: SessionService;
      devices: DeviceService;
      passwords: PasswordHasher;
      codes: VerificationCodes;
      mailer: Mailer;
      clock: Clock;
      logger: Logger;
      appUrl: string;
    },
  ) {}

  // Emails a reset link that works once. It always gives the same answer, including the same resend time, so
  // nobody can use it to find out whether an email is registered.
  async requestReset(input: { email: string }): Promise<{ resendAvailableAt: string }> {
    const now = this.deps.clock.now();
    const answer = {
      resendAvailableAt: addSeconds(now, IDENTITY_POLICY.resetResendCooldown).toISOString(),
    };
    const user = await this.deps.users.findByEmail(Email.parse(input.email));
    if (!user || user.status === 'deleted' || user.status === 'suspended') return answer;

    const latest = await this.deps.resets.latestForUser(user.id);
    if (latest && latest.createdAt.getTime() + IDENTITY_POLICY.resetResendCooldown * 1000 > now.getTime())
      return answer;

    const token = generateToken(RESET_PREFIX);
    await this.deps.resets.create({
      id: newId(),
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: addSeconds(now, IDENTITY_POLICY.resetLinkTtl),
      createdAt: now,
    });
    const url = `${this.deps.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    this.deps.mailer
      .send(passwordResetEmail(user.email.value, this.firstName(user), url))
      .catch((err: unknown) =>
        this.deps.logger.error({ err, userId: user.id }, 'password reset email failed'),
      );
    return answer;
  }

  // Lets the reset page say right away that a link has expired or was already used.
  async checkResetLink(token: string): Promise<{ expiresAt: string }> {
    const reset = await this.loadReset(token);
    return { expiresAt: reset.expiresAt.toISOString() };
  }

  async resetPassword(input: { token: string; newPassword: string }): Promise<void> {
    const reset = await this.loadReset(input.token);
    const user = await this.deps.users.findById(reset.userId);
    if (!user) throw linkInvalid();
    await this.replacePassword(user, input.newPassword, async () => {
      if (!(await this.deps.resets.markUsed(reset.id, this.deps.clock.now()))) throw linkExpired();
      await this.deps.resets.invalidateForUser(user.id, this.deps.clock.now());
      await this.deps.sessions.logoutEverywhere(user.id, 'password_reset');
      await this.deps.devices.revokeAllTrust(user.id);
    });
  }

  // Emails a code to an account that has no password yet, such as a Google-only one. Setting the first password
  // needs this code, so a stolen session alone can't add a password and keep access.
  async sendSetupCode(
    auth: AuthContext,
  ): Promise<{ emailHint: string; codeExpiresAt: string; resendAvailableAt: string }> {
    const user = await this.deps.users.findById(auth.userId);
    if (!user) throw invalidCredentials();
    if (user.passwordHash) throw passwordAlreadySet();
    const issued = await this.deps.codes.issue(user.id, 'password_setup', user.email.value);
    this.deps.mailer
      .send(passwordSetupCodeEmail(user.email.value, this.firstName(user), issued.code))
      .catch((err: unknown) =>
        this.deps.logger.error({ err, userId: user.id }, 'password setup email failed'),
      );
    return {
      emailHint: maskEmail(user.email.value),
      codeExpiresAt: issued.expiresAt.toISOString(),
      resendAvailableAt: issued.resendAvailableAt.toISOString(),
    };
  }

  // Changes the signed-in user's password and signs them out everywhere else. An account without a password
  // proves itself with the emailed setup code instead of the current password.
  async changePassword(
    auth: AuthContext,
    input: { currentPassword?: string | undefined; code?: string | undefined; newPassword: string },
  ): Promise<void> {
    const user = await this.deps.users.findById(auth.userId);
    if (!user) throw invalidCredentials();
    if (user.passwordHash) {
      if (
        !input.currentPassword ||
        !(await this.deps.passwords.verify(user.passwordHash, input.currentPassword))
      ) {
        throw new DomainRuleError('current_password_incorrect', 'Your current password is not right.');
      }
    } else {
      if (!input.code) {
        throw new DomainRuleError(
          'setup_code_required',
          'Ask for a code by email, then enter it to set your password.',
        );
      }
      await this.deps.codes.verify(user.id, 'password_setup', user.email.value, input.code.trim());
    }
    await this.replacePassword(user, input.newPassword, () =>
      this.deps.sessions.logoutEverywhere(user.id, 'password_changed', auth.familyId),
    );
  }

  private async replacePassword(
    user: User,
    newPassword: string,
    sideEffects: () => Promise<void>,
  ): Promise<void> {
    assertPasswordPolicy(newPassword, 'newPassword');
    const previous = await this.deps.history.recent(user.id, PASSWORD_HISTORY_DEPTH);
    for (const hash of [user.passwordHash, ...previous]) {
      if (hash && (await this.deps.passwords.verify(hash, newPassword))) {
        throw new DomainRuleError(
          'password_reused',
          'Choose a password you have not used on AskMico before.',
        );
      }
    }
    const now = this.deps.clock.now();
    const hash = await this.deps.passwords.hash(newPassword);
    await this.deps.db.transaction(async () => {
      user.changePassword(hash, now);
      await this.deps.users.save(user);
      await this.deps.history.add(user.id, hash, now);
      await sideEffects();
    });
    this.deps.mailer
      .send(passwordChangedEmail(user.email.value, this.firstName(user)))
      .catch((err: unknown) =>
        this.deps.logger.error({ err, userId: user.id }, 'password changed email failed'),
      );
  }

  private async loadReset(token: string): Promise<PasswordResetRecord> {
    if (!token.startsWith(`${RESET_PREFIX}_`)) throw linkInvalid();
    const reset = await this.deps.resets.findByHash(hashToken(token));
    if (!reset) throw linkInvalid();
    if (reset.usedAt || reset.expiresAt <= this.deps.clock.now()) throw linkExpired();
    return reset;
  }

  private firstName(user: User): string {
    return user.fullName.split(' ')[0] ?? user.fullName;
  }
}
