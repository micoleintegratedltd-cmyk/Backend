import {
  generateTotpSecret,
  totpUri,
  verifyTotp,
  type PasswordHasher,
} from '../../../shared/crypto/index.js';
import {
  DomainRuleError,
  maskPhone,
  NotFoundError,
  type AuthContext,
  type Clock,
} from '../../../shared/kernel/index.js';
import { incorrectCode } from '../domain/errors.js';
import type { TwoStepRepository, UserRepository } from '../domain/repositories.js';
import type { User } from '../domain/user.js';
import { normaliseAnswer } from './authentication-flow.js';

export interface TwoStepView {
  sms: { enabled: boolean; phone: string | null; available: boolean };
  authenticatorApp: { enabled: boolean };
  securityQuestion: { set: boolean; question: string | null };
  loginAlerts: boolean;
}

// Settings for two-step verification and login alerts.
export class TwoStepService {
  constructor(
    private readonly deps: {
      users: UserRepository;
      twoStep: TwoStepRepository;
      passwords: PasswordHasher;
      clock: Clock;
    },
  ) {}

  async view(userId: string): Promise<TwoStepView> {
    const user = await this.user(userId);
    const settings = await this.deps.twoStep.get(userId);
    return {
      sms: {
        enabled: settings.smsEnabled && user.isPhoneVerified,
        phone: user.phone ? maskPhone(user.phone.value) : null,
        available: user.isPhoneVerified,
      },
      authenticatorApp: { enabled: settings.totpEnabled },
      securityQuestion: { set: settings.securityAnswerHash !== null, question: settings.securityQuestion },
      loginAlerts: settings.loginAlerts,
    };
  }

  async setSms(auth: AuthContext, enabled: boolean, password?: string): Promise<TwoStepView> {
    const user = await this.user(auth.userId);
    if (enabled && !user.isPhoneVerified) {
      throw new DomainRuleError(
        'phone_not_verified',
        'Verify your phone number before turning on SMS codes.',
      );
    }
    if (!enabled) await this.confirmPassword(user, password);
    await this.deps.twoStep.update(user.id, { smsEnabled: enabled });
    return this.view(user.id);
  }

  // Creates a secret for an authenticator app. It only switches on after the user confirms a code from the
  // app.
  async beginAuthenticator(auth: AuthContext): Promise<{ secret: string; otpauthUri: string }> {
    const user = await this.user(auth.userId);
    const secret = generateTotpSecret();
    await this.deps.twoStep.update(user.id, { totpSecret: secret, totpEnabled: false, totpLastStep: null });
    return { secret, otpauthUri: totpUri(secret, user.email.value) };
  }

  async confirmAuthenticator(auth: AuthContext, code: string): Promise<TwoStepView> {
    const settings = await this.deps.twoStep.get(auth.userId);
    if (!settings.totpSecret)
      throw new DomainRuleError('authenticator_not_started', 'Start authenticator setup first.');
    const step = verifyTotp(settings.totpSecret, code.trim(), this.deps.clock.now());
    if (step === null) throw incorrectCode(1);
    await this.deps.twoStep.update(auth.userId, { totpEnabled: true, totpLastStep: step });
    return this.view(auth.userId);
  }

  async disableAuthenticator(auth: AuthContext, password?: string): Promise<TwoStepView> {
    await this.confirmPassword(await this.user(auth.userId), password);
    await this.deps.twoStep.update(auth.userId, { totpEnabled: false, totpSecret: null, totpLastStep: null });
    return this.view(auth.userId);
  }

  async setSecurityQuestion(auth: AuthContext, question: string, answer: string): Promise<TwoStepView> {
    const normalised = normaliseAnswer(answer);
    if (normalised.length < 3)
      throw new DomainRuleError('answer_too_short', 'Use an answer of at least 3 characters.');
    await this.deps.twoStep.update(auth.userId, {
      securityQuestion: question.trim(),
      securityAnswerHash: await this.deps.passwords.hash(normalised),
    });
    return this.view(auth.userId);
  }

  async setLoginAlerts(auth: AuthContext, enabled: boolean): Promise<TwoStepView> {
    await this.deps.twoStep.update(auth.userId, { loginAlerts: enabled });
    return this.view(auth.userId);
  }

  private async user(userId: string): Promise<User> {
    const user = await this.deps.users.findById(userId);
    if (!user) throw new NotFoundError('Account');
    return user;
  }

  // Turning protection off needs the password, so someone who has only stolen a session can't weaken the
  // account.
  private async confirmPassword(user: User, password?: string): Promise<void> {
    if (!user.passwordHash) return;
    if (!password || !(await this.deps.passwords.verify(user.passwordHash, password))) {
      throw new DomainRuleError(
        'current_password_incorrect',
        'Enter your current password to make this change.',
      );
    }
  }
}
