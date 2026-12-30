import type { PasswordHasher } from '../../../shared/crypto/index.js';
import { isUniqueViolation, type Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { DomainRuleError, maskPhone, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { CodeTexter } from '../../../shared/sms/index.js';
import { phoneTaken } from '../domain/errors.js';
import { PhoneNumber } from '../domain/phone-number.js';
import type { TwoStepRepository, UserRepository } from '../domain/repositories.js';
import type { User } from '../domain/user.js';
import type { VerificationCodes } from './verification-codes.js';

// Adds or changes a phone number and confirms it with an SMS code.
export class PhoneService {
  constructor(
    private readonly deps: {
      db: Database;
      users: UserRepository;
      twoStep: TwoStepRepository;
      passwords: PasswordHasher;
      codes: VerificationCodes;
      textCodes: CodeTexter;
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

    // If the text can't be sent, the new number and code are undone, so the resend timer doesn't start.
    const issued = await this.deps.db.transaction(async () => {
      user.setPhone(phone);
      await this.deps.users.save(user);
      const code = await this.deps.codes.issue(user.id, 'phone_verification', phone.value);
      await this.deps.textCodes.send({
        to: phone.value,
        userId: user.id,
        code: code.code,
        body: `Your AskMico verification code is ${code.code}. It expires in 10 minutes. Never share it.`,
      });
      return code;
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
    const checked = await this.deps.textCodes.check(user.phone.value, code.trim());
    if (checked === null) {
      await this.deps.codes.verify(user.id, 'phone_verification', user.phone.value, code.trim());
    } else {
      await this.deps.codes.settleChecked(user.id, 'phone_verification', checked);
    }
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
