import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { signInAdmin } from '../../helpers/identity.js';
import { setEscrowAccount } from '../../helpers/payments.js';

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
      payments: { currency: 'NGN', checkout: true, bankTransfer: false, payaza: null },
      units: { amounts: 'kobo', startingPrice: 'naira' },
      uploads: expect.any(Object),
      supportEmail: 'support@askmico.test',
    });
    expect(res.body.data.uploads.paymentReceipt).toEqual({
      maxBytes: 10 * 1024 * 1024,
      contentTypes: ['image/jpeg', 'image/png', 'application/pdf'],
    });
    expect(Object.keys(res.body.data.uploads)).toHaveLength(10);
  });

  it('turns bank transfer on once an admin sets the escrow account', async () => {
    await setEscrowAccount(h, await signInAdmin(h));
    const res = await h.http.get('/api/v1/config').expect(200);
    expect(res.body.data.payments.bankTransfer).toBe(true);
  });
});
