import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TwilioSmsSender, TwilioVerifyCodes } from '../../src/shared/sms/index.js';

const SID = `AC${'1'.repeat(32)}`;
const VERIFY = `VA${'2'.repeat(32)}`;
const logger = pino({ level: 'silent' });

const answer = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Calls the fetch stub saw, with the form fields decoded.
const calls = (fetch: ReturnType<typeof vi.fn>) =>
  (fetch.mock.calls as [string, RequestInit][]).map(([url, init]) => ({
    url,
    auth: (init.headers as Record<string, string>)['Authorization'],
    fields: Object.fromEntries(init.body as URLSearchParams),
  }));

describe('Twilio', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('starts and checks a Verify code with the account login', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(answer(201, { status: 'pending' }))
      .mockResolvedValueOnce(answer(200, { status: 'approved' }))
      .mockResolvedValueOnce(answer(200, { status: 'pending' }))
      .mockResolvedValueOnce(answer(404, { code: 20404 }));
    vi.stubGlobal('fetch', fetch);
    const verify = new TwilioVerifyCodes(
      { accountSid: SID, authToken: 'tok', verifyServiceSid: VERIFY },
      logger,
    );

    await verify.send({ to: '+2348030000000' });
    expect(await verify.check('+2348030000000', '123456')).toBe(true);
    expect(await verify.check('+2348030000000', '000000')).toBe(false);
    expect(await verify.check('+2348030000000', '123456')).toBe(false);

    const [start, check] = calls(fetch);
    expect(start).toEqual({
      url: `https://verify.twilio.com/v2/Services/${VERIFY}/Verifications`,
      auth: `Basic ${Buffer.from(`${SID}:tok`).toString('base64')}`,
      fields: { To: '+2348030000000', Channel: 'sms' },
    });
    expect(check!.url).toBe(`https://verify.twilio.com/v2/Services/${VERIFY}/VerificationCheck`);
    expect(check!.fields).toEqual({ To: '+2348030000000', Code: '123456' });
  });

  it('turns a Twilio refusal or an unreachable Twilio into sms_unavailable', async () => {
    const verify = new TwilioVerifyCodes(
      { accountSid: SID, authToken: 'tok', verifyServiceSid: VERIFY },
      logger,
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(401, { code: 20003 })));
    await expect(verify.send({ to: '+2348030000000' })).rejects.toMatchObject({ code: 'sms_unavailable' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(verify.check('+2348030000000', '1')).rejects.toMatchObject({ code: 'sms_unavailable' });
  });

  it('sends ordinary texts from a number or through a Messaging Service', async () => {
    const fetch = vi.fn().mockResolvedValue(answer(201));
    vi.stubGlobal('fetch', fetch);
    const message = { to: '+2348030000000', body: 'Job update', userId: 'u1', kind: 'notice' as const };

    await new TwilioSmsSender({ accountSid: SID, authToken: 'tok', from: '+15005550006' }, logger).send(
      message,
    );
    await new TwilioSmsSender(
      { accountSid: SID, authToken: 'tok', from: `MG${'3'.repeat(32)}` },
      logger,
    ).send(message);

    const [fromNumber, fromService] = calls(fetch);
    expect(fromNumber!.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    expect(fromNumber!.fields).toEqual({ To: '+2348030000000', Body: 'Job update', From: '+15005550006' });
    expect(fromService!.fields).toEqual({
      To: '+2348030000000',
      Body: 'Job update',
      MessagingServiceSid: `MG${'3'.repeat(32)}`,
    });
  });
});
