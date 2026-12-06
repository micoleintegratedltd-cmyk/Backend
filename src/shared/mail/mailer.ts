export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  tag?: string;
}

/** Outbound email port. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}
