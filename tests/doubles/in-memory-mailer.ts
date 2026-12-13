import type { Mailer, MailMessage } from '../../src/shared/mail/index.js';

// Keeps outgoing emails in memory instead of sending them.
export class InMemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  to(address: string): MailMessage[] {
    return this.sent.filter((message) => message.to === address);
  }

  lastCodeFor(address: string, tag = 'verification'): string {
    const message = this.to(address).findLast((m) => m.tag === tag);
    const code = message?.text.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error(`No verification code was emailed to ${address}`);
    return code;
  }

  lastResetTokenFor(address: string): string {
    const message = this.to(address).findLast((m) => m.tag === 'password_reset');
    const token = message?.text.match(/token=([^\s]+)/)?.[1];
    if (!token) throw new Error(`No reset link was emailed to ${address}`);
    return decodeURIComponent(token);
  }

  clear(): void {
    this.sent.length = 0;
  }
}
