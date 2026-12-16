import type { Mailer, MailMessage } from '../shared/mail/index.js';
import type { SmsMessage, SmsSender } from '../shared/sms/index.js';

// Keeps the 6-digit codes the API would have sent, so test accounts can be verified without a mailbox or a phone.
class CodeBook {
  private readonly codes = new Map<string, string>();

  keep(to: string, text: string): void {
    const code = /\b(\d{6})\b/.exec(text)?.[1];
    if (code) this.codes.set(to.toLowerCase(), code);
  }

  codeFor(to: string): string {
    const code = this.codes.get(to.toLowerCase());
    if (!code) throw new Error(`No code was sent to ${to}.`);
    return code;
  }
}

export class CapturingMailer extends CodeBook implements Mailer {
  send(message: MailMessage): Promise<void> {
    this.keep(message.to, message.text);
    return Promise.resolve();
  }
}

export class CapturingSms extends CodeBook implements SmsSender {
  send(message: SmsMessage): Promise<void> {
    this.keep(message.to, message.body);
    return Promise.resolve();
  }
}
