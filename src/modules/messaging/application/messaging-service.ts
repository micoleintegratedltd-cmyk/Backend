import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, ValidationError, type Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { ProjectsApi } from '../../projects/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import { hideContacts } from '../domain/contact-filter.js';
import { SUPPORT_TEAM_ID, type Conversation, type Message, type Side } from '../domain/conversation.js';
import { cannotMessage, conversationClosed } from '../domain/errors.js';
import type { ConversationRepository, MessageRepository } from '../domain/repositories.js';
import { otherSide, sameSide, sideIn, type ChatMembers, type Members } from './chat-members.js';
import type { TicketService } from './ticket-service.js';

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

// Most conversations shown in the inbox.
const INBOX_SIZE = 100;

export interface MessagingDeps {
  db: Database;
  conversations: ConversationRepository;
  messages: MessageRepository;
  members: ChatMembers;
  projects: ProjectsApi;
  vendors: VendorsApi;
  rateLimiter: RateLimiter;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
  tickets: TicketService;
}

// Where a request comes from. Admins answer support chats only through the support desk, with an admin
// session; in the app they are like anyone else.
export type Channel = 'app' | 'support_desk';

// A conversation as one person in it sees it.
export interface ChatAccess {
  conversation: Conversation;
  side: Side;
  members: Members;
}

// Chats between a customer and a provider about a project, or a customer and a store. An agency's staff on
// the job take part on the agency's side.
export class MessagingService {
  constructor(private readonly deps: MessagingDeps) {}

  beginUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(MESSAGE_UPLOAD, userId, file);
  }

  // Opens the conversation about a project, starting it if it's the first time. The project must have been
  // sent to the provider.
  async open(
    userId: string,
    side: Side,
    input: { projectId: string; providerId?: string },
  ): Promise<Conversation> {
    const project = await this.deps.projects.get(input.projectId);
    if (!project) throw new NotFoundError('Project');
    const providerId = side === 'provider' ? userId : input.providerId;
    if (side === 'customer' && project.customerId !== userId) throw new NotFoundError('Project');
    if (!providerId)
      throw new ValidationError([{ path: 'providerId', message: 'Pick the artisan to message.' }]);
    return this.start(project, providerId);
  }

  // Agency staff open the chat about a job they are working on, on behalf of the agency.
  async openAsStaff(userId: string, projectId: string): Promise<Conversation> {
    const joined = (await this.deps.members.staffProjects(userId)).find((p) => p.projectId === projectId);
    const project = joined ? await this.deps.projects.get(projectId) : null;
    if (!joined || !project) throw new NotFoundError('Project');
    return this.start(project, joined.ownerId);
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

  // The person's chat with the AskMico team, started the first time they open it.
  openSupport(userId: string): Promise<Conversation> {
    return this.deps.conversations.findOrCreate({
      kind: 'support',
      projectId: null,
      customerId: userId,
      providerId: SUPPORT_TEAM_ID,
      title: 'AskMico Support',
      createdAt: this.deps.clock.now(),
    });
  }

  async get(userId: string, conversationId: string, channel: Channel = 'app'): Promise<ChatAccess> {
    const access = await this.find(userId, conversationId);
    const supportSide = access?.conversation.kind === 'support' && access.side === 'provider';
    if (!access || supportSide !== (channel === 'support_desk')) throw new NotFoundError('Conversation');
    return access;
  }

  // The person's conversations: their own, and for agency staff, the chats of the jobs they work on.
  async list(userId: string) {
    const { conversations, messages, members } = this.deps;
    const own = await conversations.listFor(userId, INBOX_SIZE);
    const joined = await members.staffProjects(userId);
    const staffChats = joined.length > 0 ? await conversations.listForProjects(joined, INBOX_SIZE) : [];
    const list = [...own, ...staffChats.filter((chat) => !own.some((c) => c.id === chat.id))];
    const ids = list.map((item) => item.id);
    const latest = await messages.latest(ids);
    const unread = await conversations.unreadCounts(userId, ids);
    return list
      .map((conversation) => ({
        conversation,
        latest: latest.get(conversation.id) ?? null,
        unread: unread.get(conversation.id) ?? 0,
      }))
      .sort((a, b) => (b.latest?.id ?? '').localeCompare(a.latest?.id ?? ''));
  }

  async page(
    userId: string,
    conversationId: string,
    cursor: { before?: string; after?: string; limit: number },
    channel: Channel = 'app',
  ) {
    const access = await this.get(userId, conversationId, channel);
    const messages = await this.deps.messages.page(conversationId, cursor);
    const staffNames = await this.deps.members.staffNames(access.conversation, messages);
    return { ...access, messages, staffNames };
  }

  async send(
    userId: string,
    conversationId: string,
    input: { body: string | null; attachmentKey: string | null },
    channel: Channel = 'app',
    options: { emailCopy?: boolean } = {},
  ): Promise<Message> {
    const { db, conversations, messages, uploads, events, clock, tickets } = this.deps;
    const { conversation, side, members } = await this.get(userId, conversationId, channel);
    if (!(await this.stillOpen(conversation))) throw conversationClosed();
    // People may need to give support their number; everywhere else contacts are hidden.
    const support = conversation.kind === 'support';
    const cleaned = input.body
      ? support
        ? { text: input.body, hidden: false }
        : hideContacts(input.body)
      : null;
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
      if (support && side === 'customer' && conversation.resolvedAt) {
        await conversations.setResolved(conversationId, null);
      }
      if (support && side === 'customer') await tickets.personWrote(conversation, message.createdAt);
      if (support && side === 'provider') await tickets.teamWrote(conversation, message.createdAt);
      await events.publish('messaging.message_sent', {
        conversationId,
        messageId: message.id,
        senderId: userId,
        recipientIds: otherSide(members, side),
        teamIds: sameSide(members, side, userId),
        preview: message.body ? message.body.slice(0, 120) : 'Sent an attachment',
        ...(options.emailCopy && message.body ? { emailBody: message.body } : {}),
      });
      return message;
    });
  }

  // Marks everything up to this message as read, or the whole conversation when no message is given. The
  // agency's side shares one read marker, so staff reading also clears it for the owner.
  async read(
    userId: string,
    conversationId: string,
    messageId?: string,
    channel: Channel = 'app',
  ): Promise<void> {
    const { conversation, side, members } = await this.get(userId, conversationId, channel);
    const upTo = messageId ?? (await this.deps.messages.latest([conversation.id])).get(conversation.id)?.id;
    if (!upTo) return;
    await this.deps.conversations.markRead(conversationId, side, upTo);
    await this.deps.events.publish('messaging.conversation_read', {
      conversationId,
      readerIds: members[side],
      otherIds: otherSide(members, side),
      upTo,
    });
  }

  // One message as the given person sees it, or null if it isn't theirs to see.
  async messageFor(userId: string, conversationId: string, messageId: string) {
    const access = await this.find(userId, conversationId);
    const message = await this.deps.messages.find(messageId);
    if (!access || message?.conversationId !== conversationId) return null;
    const staffNames = await this.deps.members.staffNames(access.conversation, [message]);
    return { ...access, message, staffNames };
  }

  // Who should see that this person is typing: the other side, and their own colleagues.
  async typingTo(userId: string, conversationId: string): Promise<string[]> {
    const access = await this.find(userId, conversationId);
    if (!access) throw new NotFoundError('Conversation');
    const { side, members } = access;
    return [...otherSide(members, side), ...sameSide(members, side, userId)];
  }

  // Unread messages across all of this person's conversations.
  async unreadTotal(userId: string): Promise<number> {
    let total = 0;
    for (const item of await this.list(userId)) total += item.unread;
    return total;
  }

  private async find(userId: string, conversationId: string): Promise<ChatAccess | null> {
    const conversation = await this.deps.conversations.find(conversationId);
    if (!conversation) return null;
    const members = await this.deps.members.of(conversation);
    const side = sideIn(members, userId);
    return side ? { conversation, side, members } : null;
  }

  private async start(project: { id: string; customerId: string; title: string }, providerId: string) {
    if (!(await this.canTalk(project.id, providerId))) throw cannotMessage();
    return this.deps.conversations.findOrCreate({
      kind: 'project',
      projectId: project.id,
      customerId: project.customerId,
      providerId,
      title: project.title,
      createdAt: this.deps.clock.now(),
    });
  }

  // A shop chat stays open while the store is public, a project chat while the request is live, and a support
  // chat always.
  private async stillOpen(conversation: Conversation): Promise<boolean> {
    if (conversation.kind === 'support') return true;
    return conversation.projectId
      ? this.canTalk(conversation.projectId, conversation.providerId)
      : this.deps.vendors.isPublic(conversation.providerId);
  }

  private async canTalk(projectId: string, providerId: string): Promise<boolean> {
    const status = await this.deps.projects.requestStatus(projectId, providerId);
    return status === 'pending' || status === 'accepted';
  }
}
