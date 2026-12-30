import type { CodeTexter } from '../../src/shared/sms/index.js';

// Stands in for Twilio Verify: it makes its own code for each number and checks it, ignoring ours.
export class FakeVerifyCodes implements CodeTexter {
  private readonly pending = new Map<string, string>();
  private next = 111111;

  send(input: { to: string }): Promise<void> {
    this.pending.set(input.to, String(this.next++));
    return Promise.resolve();
  }

  check(to: string, code: string): Promise<boolean> {
    const matched = this.pending.get(to) === code;
    if (matched) this.pending.delete(to);
    return Promise.resolve(matched);
  }

  codeFor(to: string): string {
    const code = this.pending.get(to);
    if (!code) throw new Error(`No code is waiting for ${to}`);
    return code;
  }
}
