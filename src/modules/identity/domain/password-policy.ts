import { ValidationError } from '../../../shared/kernel/index.js';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_HISTORY_DEPTH = 5;

// The password rules shown to users: at least 8 characters, with a number and an uppercase letter.
export function assertPasswordPolicy(password: string, path = 'password'): void {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) problems.push(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (password.length > PASSWORD_MAX_LENGTH) problems.push(`Use at most ${PASSWORD_MAX_LENGTH} characters.`);
  if (!/\d/.test(password)) problems.push('Include a number.');
  if (!/[A-Z]/.test(password)) problems.push('Include an uppercase letter.');
  if (problems.length > 0) {
    throw new ValidationError(
      problems.map((message) => ({ path, message })),
      'The password is too weak.',
    );
  }
}
