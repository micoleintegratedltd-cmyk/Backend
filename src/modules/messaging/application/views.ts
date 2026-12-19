import { maskName } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { Conversation, Message, Side } from '../domain/conversation.js';

// The other person's name. Artisans see the customer's surname shortened, as on the request.
async function otherPerson(identity: IdentityApi, conversation: Conversation, side: Side) {
  const otherId = side === 'customer' ? conversation.providerId : conversation.customerId;
  const user = await identity.getUser(otherId);
  const name = user ? (side === 'customer' ? user.fullName : maskName(user.fullName)) : null;
  return { id: otherId, name };
}

export async function toMessageView(
  uploads: Uploads,
  conversation: Conversation,
  side: Side,
  userId: string,
  message: Message,
) {
  const theirRead = side === 'customer' ? conversation.providerLastReadId : conversation.customerLastReadId;
  const mine = message.senderId === userId;
  return {
    id: message.id,
    mine,
    body: message.body,
    contactsHidden: message.contactsHidden,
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
    lastMessage: latest
      ? {
          preview: latest.body ? latest.body.slice(0, 120) : 'Attachment',
          mine: latest.senderId === userId,
          at: latest.createdAt,
        }
      : null,
    unread,
    createdAt: conversation.createdAt,
  };
}
