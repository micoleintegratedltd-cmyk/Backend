// project: a customer and an artisan or business about one project. shop: a customer and a store.
export type ConversationKind = 'project' | 'shop';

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

const HIDDEN = '[contact hidden]';
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const WHATSAPP = /\b(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\/\S*/gi;
// Runs of digits, spaces, dots, dashes and brackets that hold at least 10 digits, like 0803 123 4567.
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;

// Hides phone numbers, emails and WhatsApp links, so customers and artisans keep the deal on AskMico.
export function hideContacts(text: string): { text: string; hidden: boolean } {
  let hidden = false;
  const mark = () => {
    hidden = true;
    return HIDDEN;
  };
  const cleaned = text
    .replace(WHATSAPP, mark)
    .replace(EMAIL, mark)
    .replace(PHONE, (match) => (match.replace(/\D/g, '').length >= 10 ? mark() : match));
  return { text: cleaned, hidden };
}
