import { createKeyringSecret, MasterKey } from '../../src/shared/crypto/index.js';

const key = (fill: number) => Buffer.alloc(32, fill).toString('base64');
const masterSeed = Buffer.alloc(32, 1);

Object.assign(process.env, {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  APP_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  DATABASE_URL:
    process.env['TEST_DATABASE_URL'] ?? 'postgresql://askmico:askmico@127.0.0.1:5434/askmico_test',
  CRYPTO_MASTER_SEED: masterSeed.toString('base64'),
  CRYPTO_DATA_KEYS: createKeyringSecret(new MasterKey(masterSeed)),
  CRYPTO_INDEX_KEY: key(2),
  CRYPTO_OTP_KEY: key(3),
  CRYPTO_SIGNING_SEED: key(4),
  CRYPTO_SIGNING_KEY_ID: 'sig-test',
  RESEND_API_KEY: 'test',
  MAIL_FROM: 'AskMico <no-reply@askmico.test>',
  SUPPORT_EMAIL: 'support@askmico.test',
  TERMII_API_KEY: 'test',
  TERMII_SENDER_ID: 'AskMico',
  SMILE_ID_PARTNER_ID: 'test',
  SMILE_ID_API_KEY: 'test',
  SMILE_ID_CALLBACK_URL: 'http://localhost:4000/api/v1/webhooks/smile-id',
  R2_ACCOUNT_ID: 'test',
  R2_ACCESS_KEY_ID: 'test',
  R2_SECRET_ACCESS_KEY: 'test',
  R2_BUCKET: 'test',
  GOOGLE_CLIENT_IDS: 'test-client-id.apps.googleusercontent.com',
  PAYMENTS_PROVIDER: 'off',
  ESCROW_BANK_NAME: 'Providus Bank',
  ESCROW_ACCOUNT_NAME: 'AskMico Escrow Ltd',
  ESCROW_ACCOUNT_NUMBER: '9900482155',
});
