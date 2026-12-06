import type { PasswordHasher } from '../../../shared/crypto/index.js';
import type { BlindIndex } from '../../../shared/crypto/index.js';
import type { RequestMeta } from '../../../shared/http/request-meta.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/index.js';
import { Email } from '../domain/email.js';
import { accountLocked, invalidCredentials } from '../domain/errors.js';
import type { UserRepository } from '../domain/repositories.js';
import type { Role } from '../domain/roles.js';
import type { AuthenticationFlow, LoginResult } from './authentication-flow.js';
import { RATE_LIMITS } from './policies.js';

/** Email and password sign-in (A2–A4) with lockout after repeated failures. */
export class LoginService {
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly deps: {
      users: UserRepository;
      flow: AuthenticationFlow;
      passwords: PasswordHasher;
      blindIndex: BlindIndex;
      rateLimiter: RateLimiter;
      clock: Clock;
    },
  ) {}

  async login(
    input: { email: string; password: string; role?: Role | undefined },
    meta: RequestMeta,
  ): Promise<LoginResult> {
    const email = Email.parse(input.email);
    const emailKey = this.deps.blindIndex.compute('rate-limit', email.value).toString('hex');
    await this.deps.rateLimiter.consume(`login:email:${emailKey}`, RATE_LIMITS.loginPerEmail);

    const user = await this.deps.users.findByEmail(email);
    if (!user?.passwordHash) {
      await this.spendEquivalentTime(input.password);
      throw invalidCredentials();
    }
    const now = this.deps.clock.now();
    if (user.isLocked(now)) throw accountLocked(user.lockedUntil!);

    if (!(await this.deps.passwords.verify(user.passwordHash, input.password))) {
      user.recordFailedLogin(now);
      await this.deps.users.save(user);
      if (user.isLocked(now)) throw accountLocked(user.lockedUntil!);
      throw invalidCredentials();
    }

    user.recordSuccessfulLogin();
    if (this.deps.passwords.needsRehash(user.passwordHash)) {
      user.upgradePasswordHash(await this.deps.passwords.hash(input.password));
    }
    await this.deps.users.save(user);
    return this.deps.flow.afterFirstFactor(user, input.role, meta);
  }

  /** Verifies against a throwaway hash so unknown emails take as long as wrong passwords. */
  private async spendEquivalentTime(password: string): Promise<void> {
    this.dummyHash ??= this.deps.passwords.hash('askmico-timing-equaliser');
    await this.deps.passwords.verify(await this.dummyHash, password);
  }
}
