import type { Logger } from 'pino';
import { smsUnavailable, type CodeTexter } from './sms-sender.js';

export interface TwilioVerifyConfig {
  accountSid: string;
  authToken: string;
  verifyServiceSid: string;
}

const VERIFY_API = 'https://verify.twilio.com/v2';

// Twilio Verify makes the code, texts it and checks it, so our own copy of the code is never sent.
export class TwilioVerifyCodes implements CodeTexter {
  constructor(
    private readonly config: TwilioVerifyConfig,
    private readonly logger: Logger,
  ) {}

  async send(input: { to: string }): Promise<void> {
    const response = await this.call('Verifications', { To: input.to, Channel: 'sms' });
    if (!response.ok) await this.fail(response, 'Twilio Verify would not send the code');
  }

  async check(to: string, code: string): Promise<boolean> {
    const response = await this.call('VerificationCheck', { To: to, Code: code });
    // 404 means nothing is waiting for that number: the code expired, was used or had too many tries.
    if (response.status === 404) return false;
    if (!response.ok) await this.fail(response, 'Twilio Verify could not check the code');
    const body = (await response.json()) as { status?: string };
    return body.status === 'approved';
  }

  private async call(path: string, fields: Record<string, string>): Promise<Response> {
    const { accountSid, authToken, verifyServiceSid } = this.config;
    try {
      return await fetch(`${VERIFY_API}/Services/${verifyServiceSid}/${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      this.logger.error({ err }, 'could not reach Twilio Verify');
      throw smsUnavailable();
    }
  }

  // Twilio's error body has its code and message, never the credentials.
  private async fail(response: Response, message: string): Promise<never> {
    this.logger.error({ status: response.status, body: await response.text() }, message);
    throw smsUnavailable();
  }
}
