import { maskName } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { Conversation, Message, Side } from '../domain/conversation.js';

// The other person's name. Artisans see the customer's surname shortened, as on the request. In a support
// chat the other side is the AskMico team.
async function otherPerson(identity: IdentityApi, conversation: Conversation, side: Side) {
  if (conversation.kind === 'support') return { id: null, name: 'AskMico Support' };
  const otherId = side === 'customer' ? conversation.providerId : conversation.customerId;
  const user = await identity.getUser(otherId);
  const name = user ? (side === 'customer' ? user.fullName : maskName(user.fullName)) : null;
  return { id: otherId, name };
}

// Staff names are for messages an agency's staff member sent; the customer sees who wrote.
export async function toMessageView(
  uploads: Uploads,
  chat: { conversation: Conversation; side: Side; staffNames: Map<string, string> },
  userId: string,
  message: Message,
) {
  const { conversation, side, staffNames } = chat;
  const theirRead = side === 'customer' ? conversation.providerLastReadId : conversation.customerLastReadId;
  const mine = message.senderId === userId;
  return {
    id: message.id,
    mine,
    body: message.body,
    contactsHidden: message.contactsHidden,
    // AskMico removed it after a report; show "This message was removed".
    removed: message.removedAt !== null,
    // Set when someone from the agency's team sent it, rather than the agency owner.
    staff: staffNames.has(message.senderId) ? { firstName: staffNames.get(message.senderId)! } : null,
    attachment: message.attachment
      ? {
          contentType: message.attachment.contentType,
          size: message.attachment.size,
          url: await uploads.downloadUrl(message.attachment.key),
        }
      : null,
    // For your own messages: whether the other side has read it.
    read: mine ? theirRead !== null && theirRead >= message.id : null,
    createdAt: message.createdAt,
  };
}

export async function toConversationView(
  identity: IdentityApi,
  item: { conversation: Conversation; latest: Message | null; unread: number },
  userId: string,
) {
  const { conversation, latest, unread } = item;
  const side: Side = conversation.customerId === userId ? 'customer' : 'provider';
  return {
    id: conversation.id,
    kind: conversation.kind,
    projectId: conversation.projectId,
    title: conversation.title,
    with: await otherPerson(identity, conversation, side),
    lastMessage: lastMessage(latest, userId),
    unread,
    resolvedAt: conversation.resolvedAt,
    createdAt: conversation.createdAt,
  };
}

const lastMessage = (latest: Message | null, userId: string) =>
  latest
    ? {
        preview: latest.body ? latest.body.slice(0, 120) : 'Attachment',
        mine: latest.senderId === userId,
        at: latest.createdAt,
      }
    : null;

// A support chat in the team's queue: who it is with, in full, and what they hold on AskMico.
export async function toSupportView(
  identity: IdentityApi,
  item: { conversation: Conversation; latest: Message | null; unread: number },
  adminId: string,
) {
  const { conversation, latest, unread } = item;
  const user = await identity.getUser(conversation.customerId);
  return {
    id: conversation.id,
    person: user ? { id: user.id, fullName: user.fullName, roles: user.roles } : null,
    lastMessage: lastMessage(latest, adminId),
    unread,
    resolvedAt: conversation.resolvedAt,
    createdAt: conversation.createdAt,
  };
}
