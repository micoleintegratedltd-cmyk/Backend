import { Router } from 'express';
import { ForbiddenError, isProviderRole, partyOf, PROVIDER_ROLES } from '../../../shared/kernel/index.js';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AuthGuards, IdentityApi } from '../../identity/index.js';
import type { MessagingService } from '../application/messaging-service.js';
import type { SupportService } from '../application/support-service.js';
import type { TicketService } from '../application/ticket-service.js';
import { toPersonTicketView } from '../application/ticket-views.js';
import { toConversationView, toMessageView, toSupportView } from '../application/views.js';
import * as schema from './schemas.js';

// /conversations: chats between customers and providers, and customers and stores. Agency staff join the
// chats of the jobs they work on. New messages arrive over the live connection
// (/api/v1/live); ?after=<id> fetches anything missed while it was down.
export function conversationRoutes(
  service: MessagingService,
  tickets: TicketService,
  deps: { guards: AuthGuards; uploads: Uploads; identity: IdentityApi },
): Router {
  const router = Router();
  const { guards, uploads, identity } = deps;
  router.use(
    guards.authenticate,
    guards.requireRole('customer', 'vendor', 'agency_staff', 'field_verifier', ...PROVIDER_ROLES),
  );

  router.get('/', async (req, res) => {
    const userId = currentAuth(req).userId;
    const list = await service.list(userId);
    res.json({ data: await Promise.all(list.map((item) => toConversationView(identity, item, userId))) });
  });

  router.post('/', guards.unrestricted, async (req, res) => {
    const auth = currentAuth(req);
    const input = schema.openSchema.parse(req.body);
    // Buyers start shop chats, customers or providers getting materials; vendors only reply.
    if ('vendorId' in input && auth.role !== 'customer' && !isProviderRole(auth.role)) {
      throw new ForbiddenError('role_required', 'Switch to your customer account to message a store.');
    }
    if (!('vendorId' in input) && auth.role === 'vendor') {
      throw new ForbiddenError('role_required', 'Stores reply to chats customers start.');
    }
    const conversation =
      'vendorId' in input
        ? await service.openShop(auth.userId, input.vendorId)
        : auth.role === 'agency_staff'
          ? await service.openAsStaff(auth.userId, input.projectId)
          : await service.open(auth.userId, partyOf(auth.role), input);
    const [item] = (await service.list(auth.userId)).filter(
      (entry) => entry.conversation.id === conversation.id,
    );
    res.json({ data: await toConversationView(identity, item!, auth.userId) });
  });

  // The person's chat with the AskMico team, started the first time. A subject, or a booking or order the
  // question is about, starts a ticket (or updates the open one); otherwise the first message starts it.
  router.post('/support', async (req, res) => {
    const userId = currentAuth(req).userId;
    const input = schema.openSupportSchema.parse(req.body ?? {});
    const conversation = await service.openSupport(userId);
    const ticket = await tickets.start(userId, conversation, input);
    const [item] = (await service.list(userId)).filter((entry) => entry.conversation.id === conversation.id);
    res.json({
      data: { ...(await toConversationView(identity, item!, userId)), ticket: toPersonTicketView(ticket) },
    });
  });

  router.post('/uploads', async (req, res) => {
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await service.beginUpload(currentAuth(req).userId, file) });
  });

  router.get('/:id/messages', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const cursor = schema.pageQuery.parse(req.query);
    const userId = currentAuth(req).userId;
    const chat = await service.page(userId, id, cursor);
    const { messages } = chat;
    const data = await Promise.all(messages.map((message) => toMessageView(uploads, chat, userId, message)));
    // Older pages continue from the oldest message shown.
    res.json({
      data,
      nextBefore: messages.length === cursor.limit && !cursor.after ? messages.at(-1)!.id : null,
    });
  });

  router.post('/:id/messages', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.sendSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    const message = await service.send(userId, id, input);
    const chat = (await service.messageFor(userId, id, message.id))!;
    res.status(201).json({ data: await toMessageView(uploads, chat, userId, message) });
  });

  router.post('/:id/read', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { messageId } = schema.readSchema.parse(req.body ?? {});
    await service.read(currentAuth(req).userId, id, messageId);
    res.status(204).end();
  });

  return router;
}

// /admin/support: the AskMico team's support desk. Any admin can read and answer; the team shares one read
// marker per chat.
export function supportDeskRoutes(
  service: MessagingService,
  support: SupportService,
  tickets: TicketService,
  deps: { guards: AuthGuards; uploads: Uploads; identity: IdentityApi },
): Router {
  const router = Router();
  const { guards, uploads, identity } = deps;
  router.use(guards.authenticate, guards.requireAdmin('support'));

  router.get('/conversations', async (req, res) => {
    const { status, limit } = schema.supportQueueQuery.parse(req.query);
    const adminId = currentAuth(req).userId;
    const list = await support.queue(adminId, status === 'resolved', limit);
    res.json({ data: await Promise.all(list.map((item) => toSupportView(identity, item, adminId))) });
  });

  router.get('/conversations/:id/messages', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const cursor = schema.pageQuery.parse(req.query);
    const adminId = currentAuth(req).userId;
    const chat = await service.page(adminId, id, cursor, 'support_desk');
    const data = await Promise.all(
      chat.messages.map((message) => toMessageView(uploads, chat, adminId, message)),
    );
    res.json({
      data,
      nextBefore: chat.messages.length === cursor.limit && !cursor.after ? chat.messages.at(-1)!.id : null,
    });
  });

  // alsoEmail sends the reply to the person's email too, if their settings allow email.
  router.post('/conversations/:id/messages', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { alsoEmail, ...input } = schema.deskSendSchema.parse(req.body);
    const adminId = currentAuth(req).userId;
    const message = await service.send(adminId, id, input, 'support_desk', { emailCopy: alsoEmail });
    const chat = (await service.messageFor(adminId, id, message.id))!;
    res.status(201).json({ data: await toMessageView(uploads, chat, adminId, message) });
  });

  router.post('/conversations/:id/read', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { messageId } = schema.readSchema.parse(req.body ?? {});
    await service.read(currentAuth(req).userId, id, messageId, 'support_desk');
    res.status(204).end();
  });

  router.post('/conversations/:id/resolve', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const conversation = await support.setResolved(id, true);
    res.json({ data: { id: conversation.id, resolvedAt: conversation.resolvedAt } });
  });

  router.post('/conversations/:id/reopen', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const conversation = await support.setResolved(id, false);
    res.json({ data: { id: conversation.id, resolvedAt: conversation.resolvedAt } });
  });

  return router;
}
