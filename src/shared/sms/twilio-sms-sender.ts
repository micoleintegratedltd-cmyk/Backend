import type { Logger } from 'pino';
import { smsUnavailable, type SmsMessage, type SmsSender } from './sms-sender.js';

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  // A Twilio number in +234 form, a registered sender name like AskMico, or a Messaging Service SID (MG...).
  from: string;
}

const TWILIO_API = 'https://api.twilio.com/2010-04-01';

// Sends SMS through Twilio's Messages API.
export class TwilioSmsSender implements SmsSender {
  constructor(
    private readonly config: TwilioConfig,
    private readonly logger: Logger,
  ) {}

  async send(message: SmsMessage): Promise<void> {
    const { accountSid, authToken, from } = this.config;
    const form = new URLSearchParams({ To: message.to, Body: message.body });
    if (/^MG[0-9a-f]{32}$/i.test(from)) form.set('MessagingServiceSid', from);
    else form.set('From', from);

    let response: Response;
    try {
      response = await fetch(`${TWILIO_API}/Accounts/${accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      this.logger.error({ err }, 'could not reach Twilio');
      throw smsUnavailable();
    }
    if (!response.ok) {
      // Twilio's error body has its code and message, never the credentials.
      this.logger.error({ status: response.status, body: await response.text() }, 'Twilio rejected the SMS');
      throw smsUnavailable();
    }
  }
}
