import {
  AppError,
  ConflictError,
  DomainRuleError,
  ForbiddenError,
  UnauthorizedError,
} from '../../../shared/kernel/index.js';

export const invalidCredentials = () =>
  new UnauthorizedError('invalid_credentials', 'Email or password is incorrect.');

export const accountLocked = (until: Date) =>
  new AppError(423, 'account_locked', `Too many wrong attempts. Try again after ${until.toISOString()}.`);

export const emailNotVerified = () =>
  new ForbiddenError('email_not_verified', 'Verify your email to log in. We can send you a new code.');

export const accountSuspended = (until: Date | null = null) =>
  new ForbiddenError(
    'account_suspended',
    until
      ? `This account is suspended until ${until.toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' })}. Contact support for help.`
      : 'This account is suspended. Contact support for help.',
  );

export const accountRestricted = () =>
  new ForbiddenError(
    'account_restricted',
    'Your account is read-only for now. You can still see your work and get paid. Contact support for help.',
  );

export const emailTaken = () =>
  new ConflictError('email_taken', 'An account with this email already exists.');

export const phoneTaken = () =>
  new ConflictError('phone_taken', 'This phone number is already verified on another account.');

export const incorrectCode = (attemptsRemaining: number) =>
  new DomainRuleError('incorrect_code', 'That code is not right. Check it and try again.', [
    { path: 'code', message: `${attemptsRemaining} attempts remaining.` },
  ]);

export const codeExpired = () =>
  new AppError(410, 'code_expired', 'This code has expired or was used too many times. Request a new one.');

export const roleNotHeld = () => new ForbiddenError('role_not_held', 'This account does not have that role.');

export const roleClash = (held: string) =>
  new DomainRuleError(
    'role_clash',
    `This account already works as ${held.replace('_', ' ')}. Use another email for a second kind of provider account.`,
  );
