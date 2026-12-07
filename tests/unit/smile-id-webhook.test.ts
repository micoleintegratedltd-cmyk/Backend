import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SmileIdKycProvider } from '../../src/modules/artisans/index.js';

describe('Smile ID webhook signature', () => {
  const provider = new SmileIdKycProvider({
    partnerId: '2024',
    apiKey: 'smile-test-key',
    environment: 'sandbox',
    callbackUrl: 'https://api.askmico.test/api/v1/webhooks/smile-id',
    privacyPolicyUrl: 'https://askmico.test/legal/privacy-policy',
  });
  const timestamp = '2026-12-07T09:00:00.000Z';
  const valid = createHmac('sha256', 'smile-test-key').update(`${timestamp}2024sid_request`).digest('base64');

  it('accepts the documented HMAC and rejects anything else', () => {
    expect(provider.verifyWebhook(valid, timestamp)).toBe(true);
    expect(provider.verifyWebhook(valid, '2026-12-07T09:00:01.000Z')).toBe(false);
    expect(provider.verifyWebhook('not-base64!', timestamp)).toBe(false);
    expect(provider.verifyWebhook('', timestamp)).toBe(false);
  });
});
