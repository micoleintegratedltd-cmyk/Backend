import type { TwilioVerifyConfig } from '../shared/sms/index.js';
import type { Env } from './env.js';

export { loadEnv, type Env } from './env.js';

export interface AppConfig {
  env: Env['NODE_ENV'];
  port: number;
  logLevel: Env['LOG_LEVEL'];
  appUrl: string;
  brand: { logoUrl: string | null; whatsapp: string | null };
  corsOrigins: string[];
  trustProxy: number;
  databaseUrl: string;
  crypto: {
    masterSeed: Buffer;
    dataKeys: string;
    indexKey: Buffer;
    otpKey: Buffer;
    signingSeed: Buffer;
    signingKeyId: string;
  };
  mail: { resendApiKey: string; from: string; supportEmail: string };
  sms: { provider: 'email' } | ({ provider: 'twilio'; from: string | null } & TwilioVerifyConfig);
  // Null when the identity check is switched off.
  smileId: {
    partnerId: string;
    apiKey: string;
    environment: 'sandbox' | 'production';
    callbackUrl: string;
  } | null;
  storage: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string };
  google: { clientIds: string[] };
  // Null when online payments are switched off.
  payaza: {
    publicKey: string;
    secretKey: string;
    mode: 'test' | 'live';
    baseUrl: string;
    accountReference: string | null;
    transactionPin: string | null;
  } | null;
  // Null when push notifications are switched off.
  fcm: { projectId: string; clientEmail: string; privateKey: string } | null;
}

// Turns the checked environment variables into the nested config object the app uses.
export function toAppConfig(env: Env): AppConfig {
  const key = (value: string) => Buffer.from(value, 'base64');
  return {
    env: env.NODE_ENV,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    appUrl: env.APP_URL,
    brand: { logoUrl: env.BRAND_LOGO_URL ?? null, whatsapp: env.SUPPORT_WHATSAPP ?? null },
    corsOrigins: env.CORS_ORIGINS,
    trustProxy: env.TRUST_PROXY,
    databaseUrl: env.DATABASE_URL,
    crypto: {
      masterSeed: key(env.CRYPTO_MASTER_SEED),
      dataKeys: env.CRYPTO_DATA_KEYS,
      indexKey: key(env.CRYPTO_INDEX_KEY),
      otpKey: key(env.CRYPTO_OTP_KEY),
      signingSeed: key(env.CRYPTO_SIGNING_SEED),
      signingKeyId: env.CRYPTO_SIGNING_KEY_ID,
    },
    mail: { resendApiKey: env.RESEND_API_KEY, from: env.MAIL_FROM, supportEmail: env.SUPPORT_EMAIL },
    sms:
      env.SMS_PROVIDER === 'twilio'
        ? {
            provider: 'twilio',
            accountSid: env.TWILIO_ACCOUNT_SID!,
            authToken: env.TWILIO_AUTH_TOKEN!,
            verifyServiceSid: env.TWILIO_VERIFY_SERVICE_SID!,
            from: env.TWILIO_FROM ?? null,
          }
        : { provider: 'email' },
    smileId:
      env.KYC_PROVIDER === 'smile_id'
        ? {
            partnerId: env.SMILE_ID_PARTNER_ID!,
            apiKey: env.SMILE_ID_API_KEY!,
            environment: env.SMILE_ID_ENVIRONMENT,
            callbackUrl: env.SMILE_ID_CALLBACK_URL!,
          }
        : null,
    storage: {
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET,
    },
    google: { clientIds: env.GOOGLE_CLIENT_IDS },
    payaza:
      env.PAYMENTS_PROVIDER === 'payaza'
        ? {
            publicKey: env.PAYAZA_PUBLIC_KEY!,
            secretKey: env.PAYAZA_SECRET_KEY!,
            mode: env.PAYAZA_MODE,
            baseUrl: env.PAYAZA_BASE_URL.replace(/\/$/, ''),
            accountReference: env.PAYAZA_ACCOUNT_REFERENCE ?? null,
            transactionPin: env.PAYAZA_TRANSACTION_PIN ?? null,
          }
        : null,
    fcm:
      env.PUSH_PROVIDER === 'fcm'
        ? {
            projectId: env.FCM_PROJECT_ID!,
            clientEmail: env.FCM_CLIENT_EMAIL!,
            // Keys pasted from the service account file often keep their newlines as \n.
            privateKey: env.FCM_PRIVATE_KEY!.replace(/\\n/g, '\n'),
          }
        : null,
  };
}
