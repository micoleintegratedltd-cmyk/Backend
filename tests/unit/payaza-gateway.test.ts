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

  const checkoutRequest = {
    amountKobo: 3_200_050,
    reference: 'PAY-ABC123',
    customer: { email: 'amaka@gmail.com', firstName: 'Amaka', lastName: 'Eze', phone: '+2348034567890' },
    returnUrl: 'https://app.askmico.com/payments/0193',
  };

  it('converts kobo to the unit Payaza expects', () => {
    expect(gateway().checkout(checkoutRequest).amount).toBe(32_000.5);
    expect(gateway({ amountUnit: 'kobo' }).checkout(checkoutRequest).amount).toBe(3_200_050);
  });

  it("links to Payaza's payment page with the payment's reference, ending with the return address", () => {
    const url = new URL(gateway().checkout(checkoutRequest).checkoutUrl);
    expect(url.origin + url.pathname).toBe('https://payment.payaza.africa/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      merchant_key: 'PZ78-PKTEST-ABC',
      connection_mode: 'Test',
      checkout_amount: '32000.5',
      currency_code: 'NGN',
      country_code: 'NGA',
      email_address: 'amaka@gmail.com',
      first_name: 'Amaka',
      last_name: 'Eze',
      phone_number: '2348034567890',
      transaction_reference: 'PAY-ABC123',
      redirect_url: 'https://app.askmico.com/payments/0193',
    });
    expect([...url.searchParams.keys()].at(-1)).toBe('redirect_url');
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

  it("keeps Payaza's own reason when it refuses a payout", async () => {
    const payout = {
      reference: 'REF-2',
      amountKobo: 50_000,
      bankCode: '044',
      accountNumber: '0123456789',
      accountName: 'SEUN BADMUS',
      narration: 'AskMico earnings',
    };
    vi.stubGlobal('fetch', reply(400, { response_code: 400, response_message: 'Invalid bank code' }));
    expect(await gateway().sendPayout(payout)).toEqual({ status: 'failed', reason: 'Invalid bank code' });
    vi.stubGlobal('fetch', reply(400, { data: { debugMessage: 'Insufficient balance', successful: false } }));
    expect(await gateway().sendPayout(payout)).toEqual({ status: 'failed', reason: 'Insufficient balance' });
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

  it("lists banks from Payaza only, leaving out inactive ones, and says so when Payaza can't", async () => {
    vi.stubGlobal(
      'fetch',
      reply(200, {
        data: [
          { code: '000013', name: 'GTBank', active: true },
          { code: '000099', name: 'Closed Bank', active: false },
        ],
      }),
    );
    expect(await gateway().listBanks()).toEqual([{ code: '000013', name: 'GTBank' }]);
    vi.stubGlobal('fetch', reply(403, { message: 'Forbidden' }));
    await expect(gateway().listBanks()).rejects.toMatchObject({ status: 503 });
    vi.stubGlobal('fetch', reply(500, { error: 'Internal Server Error' }));
    await expect(gateway().listBanks()).rejects.toMatchObject({ status: 503 });
  });
});
