import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type {
  Conversation as ConversationRow,
  Message as MessageRow,
} from '../../../generated/prisma/client.js';
import { CONVERSATION_KINDS, type Conversation, type Message, type Side } from '../domain/conversation.js';
import type { ConversationRepository, MessageRepository, NewConversation } from '../domain/repositories.js';

const BODY = 'messaging.messages.body';

const toConversation = (row: ConversationRow): Conversation => ({
  ...row,
  kind: CONVERSATION_KINDS.find((kind) => kind === row.kind) ?? 'project',
});

const NEWEST_FIRST = [
  { lastMessageAt: { sort: 'desc' as const, nulls: 'last' as const } },
  { createdAt: 'desc' as const },
];

export class PrismaConversationRepository implements ConversationRepository {
  constructor(private readonly db: Database) {}

  // Opens the pair's conversation, or returns the one they already have. A project chat is one per project and
  // provider, a shop chat one per customer and store, and a support chat one per person.
  async findOrCreate(conversation: NewConversation): Promise<Conversation> {
    const client = this.db.client;
    await client.conversation.createMany({ data: [{ ...conversation, id: newId() }], skipDuplicates: true });
    const { kind, customerId, providerId, projectId } = conversation;
    const where =
      kind === 'project'
        ? { kind, projectId, providerId }
        : kind === 'shop'
          ? { kind, customerId, providerId }
          : { kind, customerId };
    return toConversation(await client.conversation.findFirstOrThrow({ where }));
  }

  async listSupport(filter: { resolved: boolean }, limit: number): Promise<Conversation[]> {
    const rows = await this.db.client.conversation.findMany({
      where: { kind: 'support', resolvedAt: filter.resolved ? { not: null } : null },
      orderBy: NEWEST_FIRST,
      take: limit,
    });
    return rows.map(toConversation);
  }

  async setResolved(conversationId: string, at: Date | null): Promise<void> {
    await this.db.client.conversation.update({ where: { id: conversationId }, data: { resolvedAt: at } });
  }

  async find(conversationId: string): Promise<Conversation | null> {
    const row = await this.db.client.conversation.findUnique({ where: { id: conversationId } });
    return row ? toConversation(row) : null;
  }

  async listFor(userId: string, limit: number): Promise<Conversation[]> {
    const rows = await this.db.client.conversation.findMany({
      where: { OR: [{ customerId: userId }, { providerId: userId }] },
      orderBy: NEWEST_FIRST,
      take: limit,
    });
    return rows.map(toConversation);
  }

  async listForProjects(
    pairs: { projectId: string; ownerId: string }[],
    limit: number,
  ): Promise<Conversation[]> {
    if (pairs.length === 0) return [];
    const rows = await this.db.client.conversation.findMany({
      where: { OR: pairs.map((pair) => ({ projectId: pair.projectId, providerId: pair.ownerId })) },
      orderBy: NEWEST_FIRST,
      take: limit,
    });
    return rows.map(toConversation);
  }

  // Only ever moves the read marker forward.
  async markRead(conversationId: string, side: Side, messageId: string): Promise<void> {
    if (side === 'customer') {
      await this.db.client.$executeRaw`
        UPDATE messaging.conversations
        SET customer_last_read_id = GREATEST(customer_last_read_id, ${messageId}::uuid)
        WHERE id = ${conversationId}::uuid`;
    } else {
      await this.db.client.$executeRaw`
        UPDATE messaging.conversations
        SET provider_last_read_id = GREATEST(provider_last_read_id, ${messageId}::uuid)
        WHERE id = ${conversationId}::uuid`;
    }
  }

  async unreadCounts(userId: string, conversationIds: string[]): Promise<Map<string, number>> {
    if (conversationIds.length === 0) return new Map();
    const rows = await this.db.client.$queryRaw<{ conversation_id: string; unread: bigint }[]>`
      SELECT m.conversation_id, count(*) AS unread
      FROM messaging.messages m
      JOIN messaging.conversations c ON c.id = m.conversation_id
      WHERE m.conversation_id = ANY(${conversationIds}::uuid[])
        AND m.sender_id <> ${userId}::uuid
        AND m.id > COALESCE(
          CASE WHEN c.customer_id = ${userId}::uuid THEN c.customer_last_read_id ELSE c.provider_last_read_id END,
          '00000000-0000-0000-0000-000000000000'::uuid
        )
      GROUP BY m.conversation_id`;
    return new Map(rows.map((row) => [row.conversation_id, Number(row.unread)]));
  }
}

export class PrismaMessageRepository implements MessageRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  private toMessage = (row: MessageRow): Message => ({
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    body: this.cipher.decryptNullable(row.bodyCipher, fieldContext(BODY, row.id)),
    contactsHidden: row.contactsHidden,
    attachment:
      row.attachmentKey && row.attachmentContentType && row.attachmentSize !== null
        ? { key: row.attachmentKey, contentType: row.attachmentContentType, size: row.attachmentSize }
        : null,
    removedAt: row.removedAt,
    createdAt: row.createdAt,
  });

  async add(message: Omit<Message, 'id' | 'removedAt'>): Promise<Message> {
    const id = newId();
    const client = this.db.client;
    const row = await client.message.create({
      data: {
        id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        bodyCipher: this.cipher.encryptNullable(message.body, fieldContext(BODY, id)),
        contactsHidden: message.contactsHidden,
        attachmentKey: message.attachment?.key ?? null,
        attachmentContentType: message.attachment?.contentType ?? null,
        attachmentSize: message.attachment?.size ?? null,
        createdAt: message.createdAt,
      },
    });
    await client.conversation.update({
      where: { id: message.conversationId },
      data: { lastMessageAt: message.createdAt },
    });
    return this.toMessage(row);
  }

  async find(messageId: string): Promise<Message | null> {
    const row = await this.db.client.message.findUnique({ where: { id: messageId } });
    return row ? this.toMessage(row) : null;
  }

  async remove(messageId: string, at: Date): Promise<void> {
    await this.db.client.message.update({
      where: { id: messageId },
      data: {
        bodyCipher: null,
        attachmentKey: null,
        attachmentContentType: null,
        attachmentSize: null,
        removedAt: at,
      },
    });
  }

  async page(
    conversationId: string,
    options: { before?: string; after?: string; limit: number },
  ): Promise<Message[]> {
    const rows = await this.db.client.message.findMany({
      where: {
        conversationId,
        id: { lt: options.before, gt: options.after },
      },
      orderBy: { id: options.after ? 'asc' : 'desc' },
      take: options.limit,
    });
    const messages = rows.map(this.toMessage);
    return options.after ? messages.reverse() : messages;
  }

  async latest(conversationIds: string[]): Promise<Map<string, Message>> {
    if (conversationIds.length === 0) return new Map();
    const rows = await this.db.client.message.findMany({
      where: { conversationId: { in: conversationIds } },
      orderBy: [{ conversationId: 'asc' }, { id: 'desc' }],
      distinct: ['conversationId'],
    });
    return new Map(rows.map((row) => [row.conversationId, this.toMessage(row)]));
  }
}
