import { describe, expect, it } from 'vitest';
import { loadEnv, toAppConfig } from '../../src/config/index.js';

const withoutSmileId = () => {
  const env = { ...process.env };
  delete env['SMILE_ID_PARTNER_ID'];
  delete env['SMILE_ID_API_KEY'];
  delete env['SMILE_ID_CALLBACK_URL'];
  return env;
};

describe('identity check switch', () => {
  it('needs the Smile ID settings while the check is on', () => {
    expect(() => loadEnv({ ...withoutSmileId(), KYC_PROVIDER: 'smile_id' })).toThrow(
      /SMILE_ID_PARTNER_ID: required when KYC_PROVIDER=smile_id/,
    );
  });

  it('starts without them when the check is off', () => {
    const config = toAppConfig(loadEnv({ ...withoutSmileId(), KYC_PROVIDER: 'off' }));
    expect(config.smileId).toBeNull();
  });
});

describe('push notification switch', () => {
  it('is off unless asked for, and then needs the Firebase service account', () => {
    expect(toAppConfig(loadEnv({ ...process.env })).fcm).toBeNull();
    expect(() => loadEnv({ ...process.env, PUSH_PROVIDER: 'fcm' })).toThrow(
      /FCM_PRIVATE_KEY: required when PUSH_PROVIDER=fcm/,
    );
  });

  it('accepts the private key with its newlines written as \\n, the way it sits in the JSON file', () => {
    const config = toAppConfig(
      loadEnv({
        ...process.env,
        PUSH_PROVIDER: 'fcm',
        FCM_PROJECT_ID: 'askmico-app',
        FCM_CLIENT_EMAIL: 'push@askmico-app.iam.gserviceaccount.com',
        FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n',
      }),
    );
    expect(config.fcm?.privateKey).toBe('-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n');
  });
});
