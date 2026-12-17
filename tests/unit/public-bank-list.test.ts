import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicBankList } from '../../src/modules/payments/index.js';

const reply = (status: number, body: string) => vi.fn().mockResolvedValue(new Response(body, { status }));

describe('public bank list', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads Payaza's published bank codes, once per code", async () => {
    const fetch = reply(
      200,
      [
        'Bank Code,Bank Name',
        '000014,ACCESS BANK',
        '000013,GTBANK PLC',
        '000013,GTBANK PLC',
        '090251,"UNIVERSITY OF NIGERIA, NSUKKA MICROFINANCE BANK"',
        '000031,PREMIUM TRUST  BANK',
        'not-a-code,Broken Row',
        '',
      ].join('\n'),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(new PublicBankList().listBanks()).resolves.toEqual([
      { code: '000014', name: 'ACCESS BANK' },
      { code: '000013', name: 'GTBANK PLC' },
      { code: '090251', name: 'UNIVERSITY OF NIGERIA, NSUKKA MICROFINANCE BANK' },
      { code: '000031', name: 'PREMIUM TRUST BANK' },
    ]);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      'https://docs.google.com/spreadsheets/d/1ZvJBIIHMlqIy0pRYDHL-4PYFpHWXgIYV3lZFSgseV7o/export?format=csv&gid=790657640',
    );
  });

  it('says the partner is unavailable when the list cannot be loaded', async () => {
    vi.stubGlobal('fetch', reply(500, 'Server error'));
    await expect(new PublicBankList().listBanks()).rejects.toMatchObject({
      status: 503,
      code: 'payment_partner_unavailable',
    });
  });
});
