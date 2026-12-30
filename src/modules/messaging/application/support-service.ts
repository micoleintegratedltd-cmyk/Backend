import { canUseArea, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { Conversation } from '../domain/conversation.js';
import type { ConversationRepository, MessageRepository } from '../domain/repositories.js';

export interface SupportServiceDeps {
  conversations: ConversationRepository;
  messages: MessageRepository;
  identity: Pick<IdentityApi, 'getUser'>;
  clock: Clock;
}

// The AskMico team's side of support chats: the queue, and marking chats sorted. Reading and replying use the
// normal chat, through the support desk.
export class SupportService {
  constructor(private readonly deps: SupportServiceDeps) {}

  // Open or resolved support chats, newest activity first, with what the team hasn't read yet.
  async queue(adminId: string, resolved: boolean, limit: number) {
    const { conversations, messages } = this.deps;
    const list = await conversations.listSupport({ resolved }, limit);
    const ids = list.map((conversation) => conversation.id);
    const latest = await messages.latest(ids);
    const unread = await conversations.unreadCounts(adminId, ids);
    return list.map((conversation) => ({
      conversation,
      latest: latest.get(conversation.id) ?? null,
      unread: unread.get(conversation.id) ?? 0,
    }));
  }

  async setResolved(conversationId: string, resolved: boolean): Promise<Conversation> {
    await this.support(conversationId);
    await this.deps.conversations.setResolved(conversationId, resolved ? this.deps.clock.now() : null);
    return this.support(conversationId);
  }

  // Unread support messages across the queue, for admins who work the support desk; zero for everyone else.
  async unreadFor(userId: string): Promise<number> {
    const user = await this.deps.identity.getUser(userId);
    if (!user || !canUseArea(user.adminRoles, 'support')) return 0;
    const open = await this.queue(userId, false, 100);
    return open.reduce((sum, item) => sum + item.unread, 0);
  }

  private async support(conversationId: string): Promise<Conversation> {
    const conversation = await this.deps.conversations.find(conversationId);
    if (conversation?.kind !== 'support') throw new NotFoundError('Conversation');
    return conversation;
  }
}
