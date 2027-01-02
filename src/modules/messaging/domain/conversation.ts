// project: a customer and an artisan or business about one project. shop: a customer and a store. support:
// one person and the AskMico team.
export type ConversationKind = 'project' | 'shop' | 'support';

export const CONVERSATION_KINDS: readonly ConversationKind[] = ['project', 'shop', 'support'];

// Stands in for the AskMico team on the provider side of support chats. Any active admin can answer.
export const SUPPORT_TEAM_ID = '00000000-0000-7000-8000-000000000001';

export interface Conversation {
  id: string;
  kind: ConversationKind;
  // Null for shop conversations.
  projectId: string | null;
  customerId: string;
  providerId: string;
  title: string;
  lastMessageAt: Date | null;
  customerLastReadId: string | null;
  providerLastReadId: string | null;
  // Support chats only: when the team marked it sorted.
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface Attachment {
  key: string;
  contentType: string;
  size: number;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  body: string | null;
  contactsHidden: boolean;
  attachment: Attachment | null;
  // Set when AskMico removed the message after a report.
  removedAt: Date | null;
  createdAt: Date;
}

export type Side = 'customer' | 'provider';

export const sideOf = (
  conversation: Pick<Conversation, 'customerId' | 'providerId'>,
  userId: string,
): Side | null =>
  conversation.customerId === userId ? 'customer' : conversation.providerId === userId ? 'provider' : null;

export const otherPartyOf = (conversation: Pick<Conversation, 'customerId' | 'providerId'>, side: Side) =>
  side === 'customer' ? conversation.providerId : conversation.customerId;
