import type { OtpHasher, StoredBytes } from '../../../shared/crypto/index.js';
import { addSeconds, newId, TooManyRequestsError, type Clock } from '../../../shared/kernel/index.js';
import { codeExpired, incorrectCode } from '../domain/errors.js';
import type { CodePurpose, VerificationCodeRepository } from '../domain/repositories.js';
import { IDENTITY_POLICY } from './policies.js';

// Sends and checks 6-digit codes. Each code belongs to one user, one purpose and the address it was sent to.
export class VerificationCodes {
  constructor(
    private readonly codes: VerificationCodeRepository,
    private readonly otp: OtpHasher,
    private readonly clock: Clock,
  ) {}

  async issue(
    userId: string,
    purpose: CodePurpose,
    sentTo: string,
  ): Promise<{ code: string; expiresAt: Date; resendAvailableAt: Date }> {
    const now = this.clock.now();
    const latest = await this.codes.latest(userId, purpose);
    if (latest) {
      const waitMs = latest.createdAt.getTime() + IDENTITY_POLICY.codeResendCooldown * 1000 - now.getTime();
      if (waitMs > 0)
        throw new TooManyRequestsError(
          'Wait a moment before asking for another code.',
          Math.ceil(waitMs / 1000),
        );
    }
    const sentLastHour = await this.codes.countSince(userId, purpose, addSeconds(now, -3600));
    if (sentLastHour >= IDENTITY_POLICY.codeMaxPerHour) {
      throw new TooManyRequestsError(
        'Too many codes requested. Try again in an hour or contact support.',
        3600,
      );
    }

    await this.codes.consumeAll(userId, purpose, now);
    const code = this.otp.generate();
    const expiresAt = addSeconds(now, IDENTITY_POLICY.codeTtl);
    await this.codes.create({
      id: newId(),
      userId,
      purpose,
      codeHash: this.otp.hash(purpose, `${userId}:${sentTo}`, code),
      expiresAt,
      createdAt: now,
    });
    return { code, expiresAt, resendAvailableAt: addSeconds(now, IDENTITY_POLICY.codeResendCooldown) };
  }

  // Uses up the latest code if it matches. Otherwise it fails with incorrect_code or code_expired.
  async verify(userId: string, purpose: CodePurpose, sentTo: string, code: string): Promise<void> {
    await this.settle(userId, purpose, (codeHash: StoredBytes) =>
      this.otp.matches(codeHash, purpose, `${userId}:${sentTo}`, code),
    );
  }

  // For a code the SMS provider made and checked itself: our record still sets the expiry and the number of
  // tries, so both kinds of code behave the same.
  async settleChecked(userId: string, purpose: CodePurpose, matched: boolean): Promise<void> {
    await this.settle(userId, purpose, () => matched);
  }

  private async settle(
    userId: string,
    purpose: CodePurpose,
    matches: (codeHash: StoredBytes) => boolean,
  ): Promise<void> {
    const now = this.clock.now();
    const latest = await this.codes.latest(userId, purpose);
    if (
      !latest ||
      latest.consumedAt ||
      latest.expiresAt <= now ||
      latest.attempts >= IDENTITY_POLICY.codeMaxAttempts
    ) {
      throw codeExpired();
    }
    if (matches(latest.codeHash)) {
      if (!(await this.codes.consume(latest.id, now))) throw codeExpired();
      return;
    }
    const attempts = await this.codes.incrementAttempts(latest.id);
    const remaining = IDENTITY_POLICY.codeMaxAttempts - attempts;
    if (remaining <= 0) throw codeExpired();
    throw incorrectCode(remaining);
  }
}
