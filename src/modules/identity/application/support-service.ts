import type { Logger } from '../../../shared/http/logger.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import { Email } from '../domain/email.js';
import type { SupportRepository, SupportTopic } from '../domain/repositories.js';
import { supportRequestEmail } from './emails.js';

/** "Contact support" (E1): stores the message encrypted and forwards it to the support inbox. */
export class SupportService {
  constructor(
    private readonly deps: {
      support: SupportRepository;
      mailer: Mailer;
      supportEmail: string;
      logger: Logger;
    },
  ) {}

  async submit(
    input: { email: string; topic: SupportTopic; message: string },
    userId: string | null,
  ): Promise<{ reference: string }> {
    const email = Email.parse(input.email);
    const id = newId();
    await this.deps.support.create({ id, userId, email, topic: input.topic, body: input.message.trim() });
    const reference = id.slice(-8).toUpperCase();
    this.deps.mailer
      .send(
        supportRequestEmail(
          this.deps.supportEmail,
          reference,
          input.topic,
          email.value,
          input.message.trim(),
        ),
      )
      .catch((err: unknown) => this.deps.logger.error({ err, reference }, 'support email failed'));
    return { reference };
  }
}
