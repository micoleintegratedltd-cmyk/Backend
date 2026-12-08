export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  tag?: string;
}

// The interface for sending email.
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}
