import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';

describe('public config', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('gives the frontend its settings without signing in', async () => {
    const res = await h.http.get('/api/v1/config').expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    // Exact match, so nothing else (like a secret) can slip into the response.
    expect(res.body.data).toEqual({
      google: { clientIds: ['test-client-id.apps.googleusercontent.com'] },
      payments: { currency: 'NGN', checkout: true, payaza: null },
      units: { amounts: 'kobo', startingPrice: 'naira' },
      live: { path: '/api/v1/live' },
      push: { enabled: true },
      uploads: expect.any(Object),
      supportEmail: 'support@askmico.test',
      // Set in the test settings; the logo isn't, so it comes back null.
      supportWhatsapp: '+2348000000001',
      logoUrl: null,
    });
    expect(res.body.data.uploads.verificationDocument).toEqual({
      maxBytes: 10 * 1024 * 1024,
      contentTypes: ['image/jpeg', 'image/png', 'application/pdf'],
    });
    expect(Object.keys(res.body.data.uploads).sort()).toEqual([
      'artisanPhoto',
      'customerAvatar',
      'disputeFile',
      'jobFile',
      'messageAttachment',
      'portfolio',
      'projectAttachment',
      'reviewPhoto',
      'verificationDocument',
    ]);
  });
});
