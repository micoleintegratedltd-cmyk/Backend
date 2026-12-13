import { z } from 'zod';

const base64Key = (bytes: number) =>
  z
    .string()
    .refine(
      (value) => Buffer.from(value, 'base64').length === bytes,
      `must be ${bytes} bytes, base64 encoded`,
    );

const csv = z.string().transform((value) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_URL: z.url(),
  CORS_ORIGINS: csv,
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),

  DATABASE_URL: z.url(),

  CRYPTO_MASTER_SEED: base64Key(32),
  CRYPTO_DATA_KEYS: z.string().min(100),
  CRYPTO_INDEX_KEY: base64Key(32),
  CRYPTO_OTP_KEY: base64Key(32),
  CRYPTO_SIGNING_SEED: base64Key(32),
  CRYPTO_SIGNING_KEY_ID: z.string().min(1).max(64),

  RESEND_API_KEY: z.string().min(1),
  MAIL_FROM: z.string().min(3),
  SUPPORT_EMAIL: z.email(),

  TERMII_API_KEY: z.string().min(1),
  TERMII_SENDER_ID: z.string().min(1).max(11),
  TERMII_BASE_URL: z.url().default('https://api.ng.termii.com'),

  // "off" lets artisans apply without the Smile ID check; an admin checks their ID documents by hand.
  KYC_PROVIDER: z.enum(['smile_id', 'off']).default('smile_id'),
  SMILE_ID_PARTNER_ID: z.string().min(1).optional(),
  SMILE_ID_API_KEY: z.string().min(1).optional(),
  SMILE_ID_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),
  SMILE_ID_CALLBACK_URL: z.url().optional(),

  R2_ACCOUNT_ID: z.string().min(1),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_BUCKET: z.string().min(1),

  GOOGLE_CLIENT_IDS: csv,
});

const SMILE_ID_SETTINGS = ['SMILE_ID_PARTNER_ID', 'SMILE_ID_API_KEY', 'SMILE_ID_CALLBACK_URL'] as const;

// The Smile ID settings are only needed while the identity check is switched on.
const checkedEnvSchema = envSchema.superRefine((env, ctx) => {
  if (env.KYC_PROVIDER !== 'smile_id') return;
  for (const name of SMILE_ID_SETTINGS) {
    if (!env[name])
      ctx.addIssue({ code: 'custom', path: [name], message: 'required when KYC_PROVIDER=smile_id' });
  }
});

export type Env = z.infer<typeof checkedEnvSchema>;

// Reads and checks the environment variables. If anything is wrong, it prints a clear report and exits.
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = checkedEnvSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}
