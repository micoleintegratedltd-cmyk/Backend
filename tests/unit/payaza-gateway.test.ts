import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PayazaGateway } from '../../src/modules/payments/index.js';

const gateway = (overrides: Partial<ConstructorParameters<typeof PayazaGateway>[0]> = {}) =>
  new PayazaGateway({
    publicKey: 'PZ78-PKTEST-ABC',
    secretKey: 'PZ78-SKTEST-XYZ',
    mode: 'test',
    baseUrl: 'https://api.payaza.test/live',
    accountReference: '0123456789',
    transactionPin: '123456',
    amountUnit: 'naira',
    senderName: 'AskMico',
    ...overrides,
  });

const reply = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('Payaza adapter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('checks webhook signatures over the exact raw body with the secret key', () => {
    const raw = Buffer.from('{"transaction_status":"Funds Received"}');
    const good = createHmac('sha512', 'PZ78-SKTEST-XYZ').update(raw).digest('base64');
    expect(gateway().verifyNotice(raw, good)).toBe(true);
    expect(gateway().verifyNotice(Buffer.from(`${raw.toString()} `), good)).toBe(false);
    expect(gateway().verifyNotice(raw, undefined)).toBe(false);
  });

  it('reads collection and transfer notices', () => {
    expect(
      gateway().readNotice({
        transaction_status: 'Funds Received',
        merchant_reference: 'ASK123',
        transaction_reference: 'PZ-1',
        amount_received: 320.5,
        channel: 'Card',
      }),
    ).toEqual({
      kind: 'collection',
      reference: 'ASK123',
      status: 'succeeded',
      amountKobo: 32_050,
      channel: 'Card',
      providerReference: 'PZ-1',
    });
    expect(
      gateway().readNotice({
        transaction_status: 'NIP_FAILURE',
        transaction_reference: 'P-1',
        response_message: 'Invalid account',
      }),
    ).toEqual({
      kind: 'payout',
      reference: 'P-1',
      status: 'failed',
      message: 'Invalid account',
    });
    expect(gateway().readNotice({ hello: 'world' })).toEqual({ kind: 'unknown' });
  });

  it('converts kobo to the unit Payaza expects', () => {
    expect(gateway().checkout(3_200_050).amount).toBe(32_000.5);
    expect(gateway({ amountUnit: 'kobo' }).checkout(3_200_050).amount).toBe(3_200_050);
  });

  it('sends payouts with the public key, tenant header, PIN and a single beneficiary', async () => {
    const fetch = reply(200, {
      response_code: 200,
      response_content: { response_status: 'TRANSACTION_INITIATED' },
    });
    vi.stubGlobal('fetch', fetch);
    const result = await gateway().sendPayout({
      reference: 'REF-1',
      amountKobo: 2_400_000,
      bankCode: '000015',
      accountNumber: '0123456789',
      accountName: 'SEUN BADMUS',
      narration: 'AskMico earnings',
    });
    expect(result).toEqual({ status: 'processing' });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.payaza.test/live/payout-receptor/payout');
    expect(init.headers).toMatchObject({
      Authorization: `Payaza ${Buffer.from('PZ78-PKTEST-ABC').toString('base64')}`,
      'X-TenantID': 'test',
    });
    expect(JSON.parse(init.body as string)).toMatchObject({
      transaction_type: 'nuban',
      service_payload: {
        payout_amount: 24_000,
        transaction_pin: 123456,
        account_reference: '0123456789',
        payout_beneficiaries: [
          { credit_amount: 24_000, transaction_reference: 'REF-1', bank_code: '000015' },
        ],
      },
    });
  });

  it('keeps payouts queued when the PIN is missing, and reports a refused key as unavailable', async () => {
    expect(
      (
        await gateway({ transactionPin: null }).sendPayout({
          reference: 'x',
          amountKobo: 1,
          bankCode: '1',
          accountNumber: '1',
          accountName: 'a',
          narration: 'n',
        })
      ).status,
    ).toBe('failed');
    vi.stubGlobal('fetch', reply(403, { message: 'Authentication failed' }));
    await expect(gateway().findCollection('ASK1')).rejects.toMatchObject({ status: 503 });
  });

  it('falls back to the built-in bank list when Payaza cannot list banks', async () => {
    vi.stubGlobal('fetch', reply(500, { error: 'Internal Server Error' }));
    const banks = await gateway().listBanks();
    expect(banks.find((bank) => bank.name === 'GTBank')?.code).toBe('000013');
  });
});
