import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicBankList } from '../../src/modules/payments/index.js';

const reply = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

const bank = (code: string, name: string, extra: Record<string, unknown> = {}) => ({
  code,
  name,
  active: true,
  is_deleted: false,
  type: 'nuban',
  currency: 'NGN',
  ...extra,
});

describe('public bank list', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps only active Nigerian banks, once per code', async () => {
    const fetch = reply(200, {
      status: true,
      data: [
        bank('044', 'Access Bank'),
        bank('057', 'Zenith Bank'),
        bank('057', 'Zenith Bank'),
        bank('999', 'Closed Bank', { active: false }),
        bank('998', 'Removed Bank', { is_deleted: true }),
        bank('GHS1', 'Ghana Bank', { type: 'ghipss', currency: 'GHS' }),
      ],
    });
    vi.stubGlobal('fetch', fetch);

    await expect(new PublicBankList().listBanks()).resolves.toEqual([
      { code: '044', name: 'Access Bank' },
      { code: '057', name: 'Zenith Bank' },
    ]);
    expect(String(fetch.mock.calls[0]?.[0])).toBe('https://api.paystack.co/bank?country=nigeria&perPage=500');
  });

  it('says the partner is unavailable when the list cannot be loaded', async () => {
    vi.stubGlobal('fetch', reply(500, { status: false }));
    await expect(new PublicBankList().listBanks()).rejects.toMatchObject({
      status: 503,
      code: 'payment_partner_unavailable',
    });
  });
});
