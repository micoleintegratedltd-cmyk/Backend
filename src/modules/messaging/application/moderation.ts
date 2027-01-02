import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { Message } from '../domain/conversation.js';
import type { MessageRepository } from '../domain/repositories.js';
import type { MessagingService } from './messaging-service.js';

// What the trust and safety team sees of a reported message.
export interface ReportedMessage {
  id: string;
  conversationId: string;
  senderId: string;
  body: string | null;
  hasAttachment: boolean;
  removed: boolean;
  createdAt: Date;
}

// Lets people report messages in their chats and lets AskMico remove them.
export class MessageModeration {
  constructor(
    private readonly deps: {
      service: MessagingService;
      messages: MessageRepository;
      uploads: Uploads;
      clock: Clock;
    },
  ) {}

  // A message someone else sent in one of this person's chats. Support chats with the AskMico team can't be
  // reported.
  async forReport(userId: string, messageId: string): Promise<ReportedMessage | null> {
    const message = await this.deps.messages.find(messageId);
    if (!message || message.senderId === userId) return null;
    const chat = await this.deps.service.messageFor(userId, message.conversationId, messageId);
    if (!chat || chat.conversation.kind === 'support') return null;
    return toReported(message);
  }

  async describe(messageId: string): Promise<ReportedMessage | null> {
    const message = await this.deps.messages.find(messageId);
    return message ? toReported(message) : null;
  }

  async remove(messageId: string): Promise<void> {
    const message = await this.deps.messages.find(messageId);
    if (!message || message.removedAt) return;
    await this.deps.messages.remove(messageId, this.deps.clock.now());
    await this.deps.uploads.discard(message.attachment?.key);
  }
}

const toReported = (message: Message): ReportedMessage => ({
  id: message.id,
  conversationId: message.conversationId,
  senderId: message.senderId,
  body: message.body,
  hasAttachment: message.attachment !== null,
  removed: message.removedAt !== null,
  createdAt: message.createdAt,
});
