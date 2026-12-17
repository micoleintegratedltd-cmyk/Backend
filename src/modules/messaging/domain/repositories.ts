import type { Conversation, Message, Side } from './conversation.js';

export interface ConversationRepository {
  findOrCreate(
    conversation: Omit<Conversation, 'id' | 'lastMessageAt' | 'customerLastReadId' | 'providerLastReadId'>,
  ): Promise<Conversation>;
  find(conversationId: string): Promise<Conversation | null>;
  listFor(userId: string, limit: number): Promise<Conversation[]>;
  markRead(conversationId: string, side: Side, messageId: string): Promise<void>;
  // Unread messages in each conversation for this user.
  unreadCounts(userId: string, conversationIds: string[]): Promise<Map<string, number>>;
}

export interface MessageRepository {
  add(message: Omit<Message, 'id'>): Promise<Message>;
  find(messageId: string): Promise<Message | null>;
  // Messages newest first, before the given message id, or the newest ones.
  page(
    conversationId: string,
    options: { before?: string; after?: string; limit: number },
  ): Promise<Message[]>;
  latest(conversationIds: string[]): Promise<Map<string, Message>>;
}
