import { z } from 'zod';
import { ROLES } from '../domain/roles.js';
import { SIGNUP_ROLES } from '../domain/roles.js';
import { LEGAL_DOCUMENT_KINDS } from '../domain/repositories.js';

const email = z.string().trim().min(3).max(254);
const password = z.string().min(1).max(128);
const code = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code.');
const token = z.string().min(10).max(200);

export const signupSchema = z.object({
  role: z.enum(SIGNUP_ROLES),
  fullName: z.string().trim().min(2).max(120),
  email,
  phone: z.string().trim().min(7).max(20).optional(),
  password,
  agreeToTerms: z.literal(true, { error: 'You need to agree to the terms to create an account.' }),
});

export const verifyEmailSchema = z.object({ email, code });
export const emailOnlySchema = z.object({ email });

export const loginSchema = z.object({ email, password, role: z.enum(ROLES).optional() });

export const challengeSchema = z.object({ challengeToken: token });
export const verifyChallengeSchema = z.object({
  challengeToken: token,
  method: z.enum(['sms', 'totp', 'security_question']),
  code: z.string().trim().min(1).max(200),
  trustDevice: z.boolean().default(false),
});

export const googleSignInSchema = z.object({
  idToken: z.string().min(20).max(4096),
  role: z.enum(ROLES).optional(),
});
export const googleCompleteSchema = z.object({
  registrationToken: token,
  role: z.enum(SIGNUP_ROLES),
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().min(7).max(20).optional(),
  agreeToTerms: z.literal(true, { error: 'You need to agree to the terms to create an account.' }),
});

export const refreshSchema = z.object({ refreshToken: token });
export const roleSchema = z.object({ role: z.enum(ROLES) });

export const resetCheckSchema = z.object({ token });
export const resetSchema = z.object({ token, newPassword: password });
export const changePasswordSchema = z.object({
  currentPassword: password.optional(),
  code: code.optional(),
  newPassword: password,
});

export const phoneSchema = z.object({
  phone: z.string().trim().min(7).max(20),
  currentPassword: password.optional(),
});
export const codeSchema = z.object({ code });

export const toggleWithPasswordSchema = z.object({ enabled: z.boolean(), password: password.optional() });
export const passwordConfirmSchema = z.object({ password: password.optional() });
export const authenticatorConfirmSchema = z.object({ code });
export const securityQuestionSchema = z.object({
  question: z.string().trim().min(5).max(200),
  answer: z.string().trim().min(1).max(200),
});
export const toggleSchema = z.object({ enabled: z.boolean() });

export const acceptLegalSchema = z.object({
  documentIds: z.array(z.uuid()).min(1).max(10),
  marketingOptIn: z.boolean().optional(),
});
export const documentParamSchema = z.object({ id: z.uuid() });

export const publishLegalSchema = z.object({
  kind: z.enum(LEGAL_DOCUMENT_KINDS),
  title: z.string().trim().min(3).max(120),
  summary: z.string().trim().min(10).max(500),
  body: z.string().trim().min(50).max(100_000),
  required: z.boolean(),
});

export const supportSchema = z.object({
  email,
  topic: z.enum(['cannot_log_in', 'no_verification_code', 'account_locked', 'something_else']),
  message: z.string().trim().min(10).max(4000),
});
