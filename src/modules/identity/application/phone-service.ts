import type { PasswordHasher } from '../../../shared/crypto/index.js';
import { isUniqueViolation } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { DomainRuleError, maskPhone, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { SmsSender } from '../../../shared/sms/index.js';
import { phoneTaken } from '../domain/errors.js';
import { PhoneNumber } from '../domain/phone-number.js';
import type { TwoStepRepository, UserRepository } from '../domain/repositories.js';
import type { User } from '../domain/user.js';
import type { VerificationCodes } from './verification-codes.js';

// Adds or changes a phone number and confirms it with an SMS code.
export class PhoneService {
  constructor(
    private readonly deps: {
      users: UserRepository;
      twoStep: TwoStepRepository;
      passwords: PasswordHasher;
      codes: VerificationCodes;
      sms: SmsSender;
      clock: Clock;
      logger: Logger;
    },
  ) {}

  async startVerification(
    userId: string,
    rawPhone: string,
    currentPassword?: string,
  ): Promise<{ sentTo: string; codeExpiresAt: string; resendAvailableAt: string }> {
    const phone = PhoneNumber.parse(rawPhone);
    const user = await this.deps.users.findById(userId);
    if (!user) throw new NotFoundError('Account');
    if (await this.deps.users.findOtherVerifiedByPhone(phone, user.id)) throw phoneTaken();
    await this.confirmPasswordIfGuarding(user, phone, currentPassword);

    user.setPhone(phone);
    await this.deps.users.save(user);
    const issued = await this.deps.codes.issue(user.id, 'phone_verification', phone.value);
    await this.deps.sms.send({
      to: phone.value,
      body: `Your AskMico verification code is ${issued.code}. It expires in 10 minutes. Never share it.`,
    });
    return {
      sentTo: maskPhone(phone.value),
      codeExpiresAt: issued.expiresAt.toISOString(),
      resendAvailableAt: issued.resendAvailableAt.toISOString(),
    };
  }

  // Swapping out a verified number that receives sign-in codes switches those codes off, so it needs the
  // password, the same as turning SMS codes off directly.
  private async confirmPasswordIfGuarding(user: User, phone: PhoneNumber, password?: string): Promise<void> {
    if (!user.isPhoneVerified || user.phone?.value === phone.value || !user.passwordHash) return;
    if (!(await this.deps.twoStep.get(user.id)).smsEnabled) return;
    if (!password || !(await this.deps.passwords.verify(user.passwordHash, password))) {
      throw new DomainRuleError(
        'current_password_incorrect',
        'Enter your current password to change the number that gets your sign-in codes.',
      );
    }
  }

  async confirm(userId: string, code: string): Promise<{ phone: string }> {
    const user = await this.deps.users.findById(userId);
    if (!user?.phone) throw new NotFoundError('Phone number');
    await this.deps.codes.verify(user.id, 'phone_verification', user.phone.value, code.trim());
    user.verifyPhone(this.deps.clock.now());
    try {
      await this.deps.users.save(user);
    } catch (error) {
      if (isUniqueViolation(error)) throw phoneTaken();
      throw error;
    }
    return { phone: user.phone.value };
  }
}
