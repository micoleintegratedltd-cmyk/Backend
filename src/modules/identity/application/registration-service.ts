import type { BlindIndex, PasswordHasher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { isUniqueViolation } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { RequestMeta } from '../../../shared/http/request-meta.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import {
  DomainRuleError,
  maskEmail,
  newId,
  type AuthContext,
  type Clock,
} from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import { Email } from '../domain/email.js';
import { codeExpired, emailTaken, roleClash } from '../domain/errors.js';
import { assertPasswordPolicy } from '../domain/password-policy.js';
import { PhoneNumber } from '../domain/phone-number.js';
import type { PasswordHistoryRepository, UserRepository } from '../domain/repositories.js';
import { clashesWith, SIGNUP_ROLES, type Role, type SignupRole } from '../domain/roles.js';
import { User } from '../domain/user.js';
import type { AuthenticatedResult, AuthenticationFlow } from './authentication-flow.js';
import { verificationCodeEmail } from './emails.js';
import { RATE_LIMITS } from './policies.js';
import type { SessionService } from './session-service.js';
import type { VerificationCodes } from './verification-codes.js';

export interface SignupInput {
  role: SignupRole;
  fullName: string;
  email: string;
  phone?: string | undefined;
  password: string;
}

export interface CodeDispatch {
  emailHint: string;
  codeExpiresAt: string;
  resendAvailableAt: string;
}

// Creates new accounts and adds roles to existing ones.
export class RegistrationService {
  constructor(
    private readonly deps: {
      db: Database;
      users: UserRepository;
      history: PasswordHistoryRepository;
      codes: VerificationCodes;
      flow: AuthenticationFlow;
      sessions: SessionService;
      passwords: PasswordHasher;
      blindIndex: BlindIndex;
      mailer: Mailer;
      events: EventBus;
      rateLimiter: RateLimiter;
      clock: Clock;
      logger: Logger;
    },
  ) {}

  async signup(input: SignupInput): Promise<{ userId: string } & CodeDispatch> {
    const email = Email.parse(input.email);
    const phone = input.phone ? PhoneNumber.parse(input.phone) : null;
    assertPasswordPolicy(input.password);
    if (await this.deps.users.findByEmail(email)) throw emailTaken();

    const now = this.deps.clock.now();
    const passwordHash = await this.deps.passwords.hash(input.password);
    const user = User.register({
      id: newId(),
      fullName: input.fullName,
      email,
      phone,
      passwordHash,
      role: input.role,
      emailVerified: false,
      now,
    });

    const issued = await this.deps.db
      .transaction(async () => {
        await this.deps.users.create(user);
        await this.deps.history.add(user.id, passwordHash, now);
        await this.deps.events.publish('identity.user_registered', {
          userId: user.id,
          fullName: user.fullName,
          role: input.role,
        });
        return this.deps.codes.issue(user.id, 'email_verification', email.value);
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw emailTaken();
        throw error;
      });

    this.sendCode(user, issued.code);
    return {
      userId: user.id,
      emailHint: maskEmail(email.value),
      codeExpiresAt: issued.expiresAt.toISOString(),
      resendAvailableAt: issued.resendAvailableAt.toISOString(),
    };
  }

  // Checks the code from the sign-up email and signs the new user in.
  async verifyEmail(input: { email: string; code: string }, meta: RequestMeta): Promise<AuthenticatedResult> {
    const email = Email.parse(input.email);
    const emailKey = this.deps.blindIndex.compute('rate-limit', email.value).toString('hex');
    await this.deps.rateLimiter.consume(`verify-email:${emailKey}`, RATE_LIMITS.codes);
    const user = await this.deps.users.findByEmail(email);
    if (!user || user.status !== 'pending_verification') throw codeExpired();

    await this.deps.codes.verify(user.id, 'email_verification', email.value, input.code.trim());
    user.verifyEmail(this.deps.clock.now());
    await this.deps.users.save(user);
    return this.deps.flow.startSession(user, this.deps.flow.resolveRole(user, undefined), meta, {
      alert: false,
    });
  }

  // Sends a new code. The reply is the same whether or not the email is registered.
  async resendEmailCode(input: { email: string }): Promise<CodeDispatch | null> {
    const email = Email.parse(input.email);
    const user = await this.deps.users.findByEmail(email);
    if (!user || user.status !== 'pending_verification') return null;
    const issued = await this.deps.codes.issue(user.id, 'email_verification', email.value);
    this.sendCode(user, issued.code);
    return {
      emailHint: maskEmail(email.value),
      codeExpiresAt: issued.expiresAt.toISOString(),
      resendAvailableAt: issued.resendAvailableAt.toISOString(),
    };
  }

  // Gives the signed-in account another role and switches the session over to it.
  async addRole(auth: AuthContext, role: Role): Promise<Role[]> {
    if (!(SIGNUP_ROLES as readonly Role[]).includes(role)) {
      throw new DomainRuleError('role_not_available', 'This account type is not open for sign-up yet.');
    }
    const user = await this.deps.users.findById(auth.userId);
    if (!user) throw codeExpired();
    const clash = clashesWith(user.roles, role);
    if (clash) throw roleClash(clash);
    if (!user.hasRole(role)) {
      await this.deps.db.transaction(async () => {
        user.addRole(role);
        await this.deps.users.addRole(user.id, role);
        await this.deps.events.publish('identity.role_added', {
          userId: user.id,
          fullName: user.fullName,
          role,
        });
      });
    }
    await this.deps.sessions.setActiveRole(auth.sessionId, role);
    return [...user.roles];
  }

  private sendCode(user: User, code: string): void {
    this.deps.mailer
      .send(verificationCodeEmail(user.email.value, user.fullName.split(' ')[0] ?? user.fullName, code))
      .catch((err: unknown) => this.deps.logger.error({ err, userId: user.id }, 'verification email failed'));
  }
}
