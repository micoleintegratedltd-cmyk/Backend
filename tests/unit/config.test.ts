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
