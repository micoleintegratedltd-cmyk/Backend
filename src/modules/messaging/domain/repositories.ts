import type { SupportTicket, TicketPriority, TicketStatus } from './ticket.js';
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

export interface TicketFilter {
  statuses: TicketStatus[];
  // An admin's id, or null for tickets nobody owns yet.
  ownerId?: string | null;
  priority?: TicketPriority;
  limit: number;
}

export interface TicketRepository {
  // The person's ticket that is not closed yet.
  openFor(userId: string): Promise<SupportTicket | null>;
  // The person's most recently closed ticket, optionally one opened before the given time.
  lastClosedFor(userId: string, openedBefore?: Date): Promise<SupportTicket | null>;
  find(id: string): Promise<SupportTicket | null>;
  // Null when another ticket for the person was opened at the same moment.
  create(
    ticket: Pick<SupportTicket, 'conversationId' | 'userId' | 'subject' | 'jobId' | 'orderId'> & {
      awaitingSince: Date | null;
      replyBy: Date | null;
      at: Date;
    },
  ): Promise<SupportTicket | null>;
  update(
    id: string,
    patch: Partial<Omit<SupportTicket, 'id' | 'number' | 'conversationId' | 'userId' | 'createdAt'>>,
  ): Promise<SupportTicket>;
  // Open and waiting tickets by when they should be answered, the rest newest first.
  list(filter: TicketFilter): Promise<SupportTicket[]>;
  // Tickets not closed yet: how many are open, waiting, the admin's own and nobody's.
  counts(adminId: string): Promise<{ open: number; waiting: number; mine: number; unassigned: number }>;
}
