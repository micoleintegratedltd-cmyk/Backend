import type { PushMessage, PushResult, PushSender } from '../../src/modules/notifications/index.js';

// Keeps push notifications in memory. Tokens marked dead answer the way Firebase does for an uninstalled app.
export class InMemoryPush implements PushSender {
  readonly sent: { token: string; message: PushMessage }[] = [];
  readonly dead = new Set<string>();
  // Tokens Firebase refuses with an error, like during an outage.
  readonly broken = new Set<string>();

  send(token: string, message: PushMessage): Promise<PushResult> {
    if (this.dead.has(token)) return Promise.resolve('invalid_token');
    if (this.broken.has(token)) return Promise.reject(new Error('Firebase is unavailable'));
    this.sent.push({ token, message });
    return Promise.resolve('sent');
  }

  to(token: string): PushMessage[] {
    return this.sent.filter((push) => push.token === token).map((push) => push.message);
  }

  clear(): void {
    this.sent.length = 0;
    this.dead.clear();
    this.broken.clear();
  }
}
