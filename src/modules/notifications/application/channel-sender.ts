import { renderEmail, type Mailer } from '../../../shared/mail/index.js';
import type { SmsSender } from '../../../shared/sms/index.js';
import type { UserSummary } from '../../identity/index.js';
import type { Channel } from '../domain/notification.js';

export interface Copy {
  userId: string;
  type: string;
  title: string;
  body: string;
  // A longer text for the email than the in-app body.
  emailBody?: string;
}

// Sends the email or SMS copy of one notification. Returns false when the copy can't go to this person, like
// an SMS to someone with no verified phone, and throws when the provider won't take it.
export class ChannelSender {
  constructor(private readonly deps: { mailer: Mailer; sms: SmsSender; appUrl: string }) {}

  async send(channel: Channel, user: UserSummary, copy: Copy): Promise<boolean> {
    if (channel === 'email') {
      const text = copy.emailBody ?? copy.body;
      await this.deps.mailer.send({
        to: user.email,
        subject: copy.title,
        text: `${text}\n\nOpen AskMico: ${this.deps.appUrl}`,
        html: renderEmail(copy.title, [text], { label: 'Open AskMico', url: this.deps.appUrl }),
        tag: copy.type,
      });
      return true;
    }
    if (!user.phone || !user.phoneVerified) return false;
    await this.deps.sms.send({
      to: user.phone,
      body: `AskMico: ${copy.title}. ${copy.body}`.slice(0, 320),
      userId: copy.userId,
      kind: 'notice',
    });
    return true;
  }
}
