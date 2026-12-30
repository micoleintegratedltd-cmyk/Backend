import type { Logger } from 'pino';
import { renderEmail, type Mailer } from '../mail/index.js';
import { smsUnavailable, type SmsMessage, type SmsSender } from './sms-sender.js';

// For test servers without a working SMS account: codes go to the account's email instead, and notices are
// dropped because the person already gets those by email. Never use it on the real launch server.
export class EmailSmsSender implements SmsSender {
  constructor(
    private readonly mailer: Mailer,
    private readonly emailOf: (userId: string) => Promise<string | null>,
    private readonly logger: Logger,
  ) {}

  async send(message: SmsMessage): Promise<void> {
    if (message.kind !== 'code') return;
    const email = await this.emailOf(message.userId);
    if (!email) throw smsUnavailable();
    const intro = `This would have been a text message to ${message.to}.`;
    try {
      await this.mailer.send({
        to: email,
        subject: 'Your AskMico text message code',
        text: `${intro}\n\n${message.body}`,
        html: renderEmail('Your text message code', [intro, message.body]),
        tag: 'sms_by_email',
      });
    } catch (err) {
      this.logger.error({ err }, 'could not email the text message code');
      throw smsUnavailable();
    }
  }
}
