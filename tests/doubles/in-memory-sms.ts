import type { SmsMessage, SmsSender } from '../../src/shared/sms/index.js';

// Keeps outgoing SMS in memory instead of sending them.
export class InMemorySms implements SmsSender {
  readonly sent: SmsMessage[] = [];

  send(message: SmsMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  lastCodeFor(phone: string): string {
    const code = this.sent.findLast((m) => m.to === phone)?.body.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error(`No code was texted to ${phone}`);
    return code;
  }

  clear(): void {
    this.sent.length = 0;
  }
}
