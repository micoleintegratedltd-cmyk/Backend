import { Resend } from 'resend';
import type { Mailer, MailMessage } from './mailer.js';

/** Sends email through the Resend API. */
export class ResendMailer implements Mailer {
  private readonly client: Resend;

  constructor(
    apiKey: string,
    private readonly from: string,
  ) {
    this.client = new Resend(apiKey);
  }

  async send(message: MailMessage): Promise<void> {
    const { error } = await this.client.emails.send({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      ...(message.tag ? { tags: [{ name: 'category', value: message.tag }] } : {}),
    });
    if (error) throw new Error(`Resend rejected the email: ${error.name} ${error.message}`);
  }
}
