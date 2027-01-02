import type { Conversation, Message, Side } from './conversation.js';

export type NewConversation = Omit<
  Conversation,
  'id' | 'lastMessageAt' | 'customerLastReadId' | 'providerLastReadId' | 'resolvedAt'
>;

export interface ConversationRepository {
  findOrCreate(conversation: NewConversation): Promise<Conversation>;
  find(conversationId: string): Promise<Conversation | null>;
  listFor(userId: string, limit: number): Promise<Conversation[]>;
  // Project chats for these project and provider pairs, like the jobs an agency's staff member works on.
  listForProjects(pairs: { projectId: string; ownerId: string }[], limit: number): Promise<Conversation[]>;
  markRead(conversationId: string, side: Side, messageId: string): Promise<void>;
  // Support chats, newest activity first, open or resolved.
  listSupport(filter: { resolved: boolean }, limit: number): Promise<Conversation[]>;
  setResolved(conversationId: string, at: Date | null): Promise<void>;
  // Unread messages in each conversation for this user.
  unreadCounts(userId: string, conversationIds: string[]): Promise<Map<string, number>>;
}

export interface MessageRepository {
  add(message: Omit<Message, 'id' | 'removedAt'>): Promise<Message>;
  find(messageId: string): Promise<Message | null>;
  // Clears the text and attachment, keeping the row so the chat still shows where it was.
  remove(messageId: string, at: Date): Promise<void>;
  // Messages newest first, before the given message id, or the newest ones.
  page(
    conversationId: string,
    options: { before?: string; after?: string; limit: number },
  ): Promise<Message[]>;
  latest(conversationIds: string[]): Promise<Map<string, Message>>;
}
