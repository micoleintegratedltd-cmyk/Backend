import type { SmsMessage, SmsSender } from './sms-sender.js';

interface TermiiConfig {
  apiKey: string;
  senderId: string;
  baseUrl: string;
}

/** Sends SMS through Termii on the DND route, which delivers to numbers on Nigeria's do-not-disturb list. */
export class TermiiSmsSender implements SmsSender {
  constructor(private readonly config: TermiiConfig) {}

  async send(message: SmsMessage): Promise<void> {
    const response = await fetch(`${this.config.baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: this.config.apiKey,
        to: message.to.replace(/^\+/, ''),
        from: this.config.senderId,
        sms: message.body,
        type: 'plain',
        channel: 'dnd',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Termii rejected the SMS with status ${response.status}: ${await response.text()}`);
    }
  }
}
