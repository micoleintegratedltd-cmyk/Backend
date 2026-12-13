import { generateToken, hashToken } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { isUniqueViolation } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { RequestMeta } from '../../../shared/http/request-meta.js';
import { addSeconds, AppError, ForbiddenError, newId, type Clock } from '../../../shared/kernel/index.js';
import { Email } from '../domain/email.js';
import { emailTaken } from '../domain/errors.js';
import { PhoneNumber } from '../domain/phone-number.js';
import type { OAuthRepository, UserRepository } from '../domain/repositories.js';
import type { Role, SignupRole } from '../domain/roles.js';
import { User } from '../domain/user.js';
import type { AuthenticatedResult, AuthenticationFlow, LoginResult } from './authentication-flow.js';
import { IDENTITY_POLICY } from './policies.js';
import type { GoogleIdTokenVerifier } from './ports.js';

const PROVIDER = 'google';
const REGISTRATION_PREFIX = 'amk_rg';

export interface RegistrationRequired {
  status: 'registration_required';
  registrationToken: string;
  email: string;
  fullName: string;
  expiresAt: string;
}

const registrationExpired = () =>
  new AppError(410, 'registration_expired', 'This Google sign-up has expired. Continue with Google again.');

// "Continue with Google": signs in accounts already linked, links an account with the same verified email, or
// starts a new sign-up.
export class GoogleAuthService {
  constructor(
    private readonly deps: {
      db: Database;
      users: UserRepository;
      oauth: OAuthRepository;
      google: GoogleIdTokenVerifier;
      flow: AuthenticationFlow;
      events: EventBus;
      clock: Clock;
    },
  ) {}

  async signIn(
    input: { idToken: string; role?: Role | undefined },
    meta: RequestMeta,
  ): Promise<LoginResult | RegistrationRequired> {
    const identity = await this.deps.google.verify(input.idToken);
    if (!identity.emailVerified) {
      throw new ForbiddenError(
        'google_email_unverified',
        'Verify your email with Google first, or sign up with email.',
      );
    }
    const email = Email.parse(identity.email);

    const linkedUserId = await this.deps.oauth.findUserId(PROVIDER, identity.subject);
    const linkedUser = linkedUserId ? await this.deps.users.findById(linkedUserId) : null;
    if (linkedUser) return this.deps.flow.afterFirstFactor(linkedUser, input.role, meta);

    const existing = await this.deps.users.findByEmail(email);
    if (existing) {
      await this.deps.db.transaction(async () => {
        await this.deps.oauth.link({
          id: newId(),
          userId: existing.id,
          provider: PROVIDER,
          subject: identity.subject,
        });
        if (existing.status === 'pending_verification') {
          existing.verifyEmail(this.deps.clock.now());
          existing.dropUnprovenCredentials();
          await this.deps.users.save(existing);
        }
      });
      return this.deps.flow.afterFirstFactor(existing, input.role, meta);
    }

    const registrationToken = generateToken(REGISTRATION_PREFIX);
    const expiresAt = addSeconds(this.deps.clock.now(), IDENTITY_POLICY.pendingOAuthTtl);
    await this.deps.oauth.createPending({
      id: newId(),
      tokenHash: hashToken(registrationToken),
      provider: PROVIDER,
      subject: identity.subject,
      email,
      fullName: identity.fullName,
      expiresAt,
    });
    return {
      status: 'registration_required',
      registrationToken,
      email: email.value,
      fullName: identity.fullName,
      expiresAt: expiresAt.toISOString(),
    };
  }

  // Finishes a Google sign-up once the person has picked a role and confirmed their details.
  async completeRegistration(
    input: {
      registrationToken: string;
      role: SignupRole;
      fullName?: string | undefined;
      phone?: string | undefined;
    },
    meta: RequestMeta,
  ): Promise<AuthenticatedResult> {
    if (!input.registrationToken.startsWith(`${REGISTRATION_PREFIX}_`)) throw registrationExpired();
    const pending = await this.deps.oauth.findPending(hashToken(input.registrationToken));
    if (!pending || pending.expiresAt <= this.deps.clock.now()) throw registrationExpired();

    const user = User.register({
      id: newId(),
      fullName: input.fullName ?? pending.fullName,
      email: pending.email,
      phone: input.phone ? PhoneNumber.parse(input.phone) : null,
      passwordHash: null,
      role: input.role,
      emailVerified: true,
      now: this.deps.clock.now(),
    });

    await this.deps.db
      .transaction(async () => {
        await this.deps.users.create(user);
        await this.deps.oauth.link({
          id: newId(),
          userId: user.id,
          provider: pending.provider,
          subject: pending.subject,
        });
        await this.deps.oauth.deletePending(pending.id);
        await this.deps.events.publish('identity.user_registered', {
          userId: user.id,
          fullName: user.fullName,
          role: input.role,
        });
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw emailTaken();
        throw error;
      });
    return this.deps.flow.startSession(user, input.role, meta, { alert: false });
  }
}
