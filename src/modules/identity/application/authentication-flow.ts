import {
  generateToken,
  hashToken,
  verifyTotp,
  type OtpHasher,
  type PasswordHasher,
} from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { RequestMeta } from '../../../shared/http/request-meta.js';
import {
  AppError,
  addSeconds,
  BadRequestError,
  DomainRuleError,
  maskPhone,
  newId,
  TooManyRequestsError,
  type Clock,
} from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import type { CodeTexter } from '../../../shared/sms/index.js';
import { accountSuspended, emailNotVerified, incorrectCode, roleNotHeld } from '../domain/errors.js';
import type {
  LoginChallengeRecord,
  LoginChallengeRepository,
  TwoStepRepository,
  UserRepository,
} from '../domain/repositories.js';
import type { Role } from '../domain/roles.js';
import type { User } from '../domain/user.js';
import type { DeviceService } from './device-service.js';
import { loginAlertEmail } from './emails.js';
import { IDENTITY_POLICY, RATE_LIMITS } from './policies.js';
import type { IssuedSession, SessionService } from './session-service.js';
import { toUserView, type UserView } from './views.js';

export type TwoStepMethod = 'sms' | 'totp' | 'security_question';

export interface AuthenticatedResult {
  status: 'authenticated';
  session: IssuedSession;
  user: UserView;
  roleSelectionRequired: boolean;
}

export interface TwoStepRequiredResult {
  status: 'two_step_required';
  challengeToken: string;
  expiresAt: string;
  methods: TwoStepMethod[];
  phoneHint: string | null;
}

export type LoginResult = AuthenticatedResult | TwoStepRequiredResult;

const CHALLENGE_PREFIX = 'amk_ch';
const challengeExpired = () =>
  new AppError(410, 'login_challenge_expired', 'This sign-in attempt has expired. Log in again.');

// The steps every sign-in ends with: account status checks, choosing a role, the second step if needed, and
// creating the session.
export class AuthenticationFlow {
  constructor(
    private readonly deps: {
      db: Database;
      users: UserRepository;
      twoStep: TwoStepRepository;
      challenges: LoginChallengeRepository;
      sessions: SessionService;
      devices: DeviceService;
      passwords: PasswordHasher;
      otp: OtpHasher;
      mailer: Mailer;
      textCodes: CodeTexter;
      rateLimiter: RateLimiter;
      clock: Clock;
      logger: Logger;
    },
  ) {}

  // Runs once the first check (password or Google) has passed.
  async afterFirstFactor(
    user: User,
    requestedRole: Role | undefined,
    meta: RequestMeta,
  ): Promise<LoginResult> {
    if (user.status === 'pending_verification') throw emailNotVerified();
    if (user.status !== 'active') throw accountSuspended(user.suspendedUntil);
    const role = this.resolveRole(user, requestedRole);

    const settings = await this.deps.twoStep.get(user.id);
    const deviceHash = this.deps.devices.hashOf(meta);
    const needsSecondStep = (settings.smsEnabled && user.isPhoneVerified) || settings.totpEnabled;
    if (needsSecondStep && !(await this.deps.devices.isTrusted(user.id, deviceHash))) {
      const challengeToken = generateToken(CHALLENGE_PREFIX);
      const expiresAt = addSeconds(this.deps.clock.now(), IDENTITY_POLICY.challengeTtl);
      await this.deps.challenges.create({
        id: newId(),
        userId: user.id,
        tokenHash: hashToken(challengeToken),
        activeRole: role,
        deviceHash,
        expiresAt,
      });
      const methods: TwoStepMethod[] = [];
      if (settings.totpEnabled) methods.push('totp');
      if (settings.smsEnabled && user.isPhoneVerified) methods.push('sms');
      if (settings.securityAnswerHash) methods.push('security_question');
      return {
        status: 'two_step_required',
        challengeToken,
        expiresAt: expiresAt.toISOString(),
        methods,
        phoneHint: methods.includes('sms') && user.phone ? maskPhone(user.phone.value) : null,
      };
    }
    return this.startSession(user, role, meta);
  }

  // Texts a login code for a sign-in that is waiting on its second step.
  async sendChallengeSms(challengeToken: string): Promise<{ sentTo: string; resendAvailableAt: string }> {
    const challenge = await this.loadChallenge(challengeToken);
    const user = await this.deps.users.findById(challenge.userId);
    const settings = await this.deps.twoStep.get(challenge.userId);
    if (!user?.phone || !user.isPhoneVerified || !settings.smsEnabled) {
      throw new BadRequestError('sms_not_available', 'SMS codes are not set up for this account.');
    }
    const now = this.deps.clock.now();
    if (challenge.codeSentAt) {
      const waitMs =
        challenge.codeSentAt.getTime() + IDENTITY_POLICY.codeResendCooldown * 1000 - now.getTime();
      if (waitMs > 0)
        throw new TooManyRequestsError(
          'Wait a moment before asking for another code.',
          Math.ceil(waitMs / 1000),
        );
    }
    const code = this.deps.otp.generate();
    const phone = user.phone.value;
    // A text that can't be sent leaves the challenge as it was, so the person can try again straight away.
    await this.deps.db.transaction(async () => {
      await this.deps.challenges.setCode(
        challenge.id,
        this.deps.otp.hash('login_challenge', challenge.id, code),
        now,
      );
      await this.deps.textCodes.send({
        to: phone,
        userId: user.id,
        code,
        body: `Your AskMico login code is ${code}. It expires in 10 minutes. Never share it.`,
      });
    });
    return {
      sentTo: maskPhone(user.phone.value),
      resendAvailableAt: addSeconds(now, IDENTITY_POLICY.codeResendCooldown).toISOString(),
    };
  }

  // Finishes the second step with an SMS code, an authenticator app code or the security question answer.
  async verifyChallenge(
    input: { challengeToken: string; method: TwoStepMethod; code: string; trustDevice: boolean },
    meta: RequestMeta,
  ): Promise<AuthenticatedResult> {
    const challenge = await this.loadChallenge(input.challengeToken);
    const user = await this.deps.users.findById(challenge.userId);
    if (!user) throw challengeExpired();
    await this.deps.rateLimiter.consume(
      `two-step:${user.id}`,
      RATE_LIMITS.twoStep,
      'Too many sign-in code attempts. Try again in an hour.',
    );

    if (!(await this.checkSecondFactor(challenge, user, input.method, input.code))) {
      const attempts = await this.deps.challenges.incrementAttempts(challenge.id);
      const remaining = IDENTITY_POLICY.challengeMaxAttempts - attempts;
      if (remaining <= 0) {
        await this.deps.challenges.consume(challenge.id, this.deps.clock.now());
        throw challengeExpired();
      }
      throw incorrectCode(remaining);
    }
    if (!(await this.deps.challenges.consume(challenge.id, this.deps.clock.now()))) throw challengeExpired();
    if (input.trustDevice && challenge.deviceHash) {
      await this.deps.devices.recordSignIn(user.id, meta);
      await this.deps.devices.trust(user.id, challenge.deviceHash);
    }
    return this.startSession(user, challenge.activeRole, meta);
  }

  // Creates the session, remembers the device, and emails a login alert if the device is new.
  async startSession(
    user: User,
    role: Role | null,
    meta: RequestMeta,
    options: { alert?: boolean } = {},
  ): Promise<AuthenticatedResult> {
    const session = await this.deps.sessions.issue(user.id, role, meta);
    const { newDevice, firstDevice } = await this.deps.devices.recordSignIn(user.id, meta);
    if (
      options.alert !== false &&
      newDevice &&
      !firstDevice &&
      (await this.deps.twoStep.get(user.id)).loginAlerts
    ) {
      this.deps.mailer
        .send(loginAlertEmail(user.email.value, user.fullName, meta.userAgent, this.deps.clock.now()))
        .catch((err: unknown) =>
          this.deps.logger.error({ err, userId: user.id }, 'login alert email failed'),
        );
    }
    return {
      status: 'authenticated',
      session,
      user: toUserView(user),
      roleSelectionRequired: role === null && user.roles.length > 1,
    };
  }

  resolveRole(user: User, requested: Role | undefined): Role | null {
    if (requested) {
      if (!user.hasRole(requested)) throw roleNotHeld();
      return requested;
    }
    return user.roles.length === 1 ? user.roles[0]! : null;
  }

  private async loadChallenge(token: string): Promise<LoginChallengeRecord> {
    if (!token.startsWith(`${CHALLENGE_PREFIX}_`)) throw challengeExpired();
    const challenge = await this.deps.challenges.findByHash(hashToken(token));
    if (!challenge || challenge.consumedAt || challenge.expiresAt <= this.deps.clock.now())
      throw challengeExpired();
    if (challenge.attempts >= IDENTITY_POLICY.challengeMaxAttempts) throw challengeExpired();
    return challenge;
  }

  private async checkSecondFactor(
    challenge: LoginChallengeRecord,
    user: User,
    method: TwoStepMethod,
    code: string,
  ): Promise<boolean> {
    const settings = await this.deps.twoStep.get(user.id);
    const now = this.deps.clock.now();
    switch (method) {
      case 'sms': {
        if (!settings.smsEnabled || !challenge.codeHash || !challenge.codeSentAt) {
          throw new DomainRuleError('sms_code_not_sent', 'Ask for an SMS code first.');
        }
        if (challenge.codeSentAt.getTime() + IDENTITY_POLICY.codeTtl * 1000 <= now.getTime())
          throw challengeExpired();
        const checked = user.phone ? await this.deps.textCodes.check(user.phone.value, code.trim()) : false;
        return (
          checked ?? this.deps.otp.matches(challenge.codeHash, 'login_challenge', challenge.id, code.trim())
        );
      }
      case 'totp': {
        if (!settings.totpEnabled || !settings.totpSecret) return false;
        const step = verifyTotp(settings.totpSecret, code.trim(), now);
        return step !== null && (await this.deps.twoStep.claimTotpStep(user.id, step));
      }
      case 'security_question': {
        if (!settings.securityAnswerHash) return false;
        return this.deps.passwords.verify(settings.securityAnswerHash, normaliseAnswer(code));
      }
    }
  }
}

// Lower-cases the answer and squashes extra spaces, so "Ikeja " and "ikeja" count as the same.
export const normaliseAnswer = (answer: string): string => answer.trim().toLowerCase().replace(/\s+/g, ' ');
