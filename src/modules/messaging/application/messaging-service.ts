import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, ValidationError, type Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { ProjectsApi } from '../../projects/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import {
  hideContacts,
  otherPartyOf,
  sideOf,
  type Conversation,
  type Message,
  type Side,
} from '../domain/conversation.js';
import { cannotMessage, conversationClosed } from '../domain/errors.js';
import type { ConversationRepository, MessageRepository } from '../domain/repositories.js';

export const MESSAGE_UPLOAD: UploadKind = {
  prefix: 'messages',
  maxBytes: 20 * 1024 * 1024,
  contentTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'video/mp4',
    'audio/mp4',
    'audio/mpeg',
    'audio/webm',
    'audio/ogg',
  ],
};

export interface MessagingDeps {
  db: Database;
  conversations: ConversationRepository;
  messages: MessageRepository;
  projects: ProjectsApi;
  vendors: VendorsApi;
  rateLimiter: RateLimiter;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
}

// The chat between a customer and an artisan about a project, from the request onwards.
export class MessagingService {
  constructor(private readonly deps: MessagingDeps) {}

  beginUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(MESSAGE_UPLOAD, userId, file);
  }

  // Opens the conversation about a project, starting it if it's the first time. The project must have been
  // sent to the artisan.

  async open(
    userId: string,
    side: Side,
    input: { projectId: string; providerId?: string },
  ): Promise<Conversation> {
    const { projects, conversations, clock } = this.deps;
    const project = await projects.get(input.projectId);
    if (!project) throw new NotFoundError('Project');
    const providerId = side === 'provider' ? userId : input.providerId;
    if (side === 'customer' && project.customerId !== userId) throw new NotFoundError('Project');
    if (!providerId)
      throw new ValidationError([{ path: 'providerId', message: 'Pick the artisan to message.' }]);
    if (!(await this.canTalk(project.id, providerId))) throw cannotMessage();
    return conversations.findOrCreate({
      kind: 'project',
      projectId: project.id,
      customerId: project.customerId,
      providerId,
      title: project.title,
      createdAt: clock.now(),
    });
  }

  // A customer opens a chat with a store customers can see. The vendor replies in it; they can't start one.
  async openShop(customerId: string, vendorId: string): Promise<Conversation> {
    const { vendors, conversations, clock } = this.deps;
    if (!(await vendors.isPublic(vendorId))) throw new NotFoundError('Store');
    // Anyone can message any store, so a customer can only open so many a day.
    await this.deps.rateLimiter.consume(`shop-chat:${customerId}`, {
      points: 50,
      windowSeconds: 24 * 60 * 60,
    });
    return conversations.findOrCreate({
      kind: 'shop',
      projectId: null,
      customerId,
      providerId: vendorId,
      title: (await vendors.storeName(vendorId)) ?? 'Store',
      createdAt: clock.now(),
    });
  }

  async get(userId: string, conversationId: string): Promise<{ conversation: Conversation; side: Side }> {
    const conversation = await this.deps.conversations.find(conversationId);
    const side = conversation ? sideOf(conversation, userId) : null;
    if (!conversation || !side) throw new NotFoundError('Conversation');
    return { conversation, side };
  }

  async list(userId: string) {
    const { conversations, messages } = this.deps;
    const list = await conversations.listFor(userId, 100);
    const ids = list.map((item) => item.id);
    const [latest, unread] = await Promise.all([
      messages.latest(ids),
      conversations.unreadCounts(userId, ids),
    ]);
    return list.map((conversation) => ({
      conversation,
      latest: latest.get(conversation.id) ?? null,
      unread: unread.get(conversation.id) ?? 0,
    }));
  }

  async page(
    userId: string,
    conversationId: string,
    cursor: { before?: string; after?: string; limit: number },
  ) {
    const { conversation, side } = await this.get(userId, conversationId);
    return { conversation, side, messages: await this.deps.messages.page(conversationId, cursor) };
  }

  async send(
    userId: string,
    conversationId: string,
    input: { body: string | null; attachmentKey: string | null },
  ): Promise<Message> {
    const { db, conversations, messages, uploads, events, clock } = this.deps;
    const { conversation, side } = await this.get(userId, conversationId);
    if (!(await this.stillOpen(conversation))) throw conversationClosed();
    const cleaned = input.body ? hideContacts(input.body) : null;
    const attachment = input.attachmentKey
      ? await uploads.confirm(MESSAGE_UPLOAD, userId, input.attachmentKey)
      : null;

    return db.transaction(async () => {
      const message = await messages.add({
        conversationId,
        senderId: userId,
        body: cleaned?.text ?? null,
        contactsHidden: cleaned?.hidden ?? false,
        attachment,
        createdAt: clock.now(),
      });
      await conversations.markRead(conversationId, side, message.id);
      await events.publish('messaging.message_sent', {
        conversationId,
        messageId: message.id,
        senderId: userId,
        recipientId: otherPartyOf(conversation, side),
        preview: message.body ? message.body.slice(0, 120) : 'Sent an attachment',
      });
      return message;
    });
  }

  // Marks everything up to this message as read, or the whole conversation when no message is given.
  async read(userId: string, conversationId: string, messageId?: string): Promise<void> {
    const { conversation, side } = await this.get(userId, conversationId);
    const upTo = messageId ?? (await this.deps.messages.latest([conversation.id])).get(conversation.id)?.id;
    if (!upTo) return;
    await this.deps.conversations.markRead(conversationId, side, upTo);
    await this.deps.events.publish('messaging.conversation_read', {
      conversationId,
      readerId: userId,
      otherId: otherPartyOf(conversation, side),
      upTo,
    });
  }

  // One message as the given person sees it, or null if it isn't theirs to see.
  async messageFor(userId: string, conversationId: string, messageId: string) {
    const conversation = await this.deps.conversations.find(conversationId);
    const side = conversation ? sideOf(conversation, userId) : null;
    const message = await this.deps.messages.find(messageId);
    if (!conversation || !side || message?.conversationId !== conversationId) return null;
    return { conversation, side, message };
  }

  // Who should see that this person is typing. Only someone in the conversation can type in it.
  async typingTo(userId: string, conversationId: string): Promise<string> {
    const { conversation, side } = await this.get(userId, conversationId);
    return otherPartyOf(conversation, side);
  }

  // Unread messages across all of this person's conversations.
  async unreadTotal(userId: string): Promise<number> {
    const { conversations } = this.deps;
    const ids = (await conversations.listFor(userId, 100)).map((conversation) => conversation.id);
    let total = 0;
    for (const count of (await conversations.unreadCounts(userId, ids)).values()) total += count;
    return total;
  }

  // A shop chat stays open while the store is public; a project chat while the request is live.
  private stillOpen(conversation: Conversation): Promise<boolean> {
    return conversation.projectId
      ? this.canTalk(conversation.projectId, conversation.providerId)
      : this.deps.vendors.isPublic(conversation.providerId);
  }

  private async canTalk(projectId: string, providerId: string): Promise<boolean> {
    const status = await this.deps.projects.requestStatus(projectId, providerId);
    return status === 'pending' || status === 'accepted';
  }
}
