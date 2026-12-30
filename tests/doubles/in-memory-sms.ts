import { smsUnavailable, type SmsMessage, type SmsSender } from '../../src/shared/sms/index.js';

// Keeps outgoing SMS in memory instead of sending them.
export class InMemorySms implements SmsSender {
  readonly sent: SmsMessage[] = [];
  private failing = false;

  // Makes every send fail the way a rejected SMS does, until clear().
  fail(): void {
    this.failing = true;
  }

  send(message: SmsMessage): Promise<void> {
    if (this.failing) return Promise.reject(smsUnavailable());
    this.sent.push(message);
    return Promise.resolve();
  }

  lastCodeFor(phone: string): string {
    const code = this.sent.findLast((m) => m.to === phone)?.body.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error(`No code was texted to ${phone}`);
    return code;
  }

  clear(): void {
    this.failing = false;
    this.sent.length = 0;
  }
}
