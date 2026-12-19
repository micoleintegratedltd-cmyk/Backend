import { Router } from 'express';
import { partyOf, PROVIDER_ROLES, ForbiddenError } from '../../../shared/kernel/index.js';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AuthGuards, IdentityApi } from '../../identity/index.js';
import type { MessagingService } from '../application/messaging-service.js';
import { toConversationView, toMessageView } from '../application/views.js';
import * as schema from './schemas.js';

// /conversations: chats between customers and artisans. New messages arrive over the live connection
// (/api/v1/live); ?after=<id> fetches anything missed while it was down.
export function conversationRoutes(
  service: MessagingService,
  deps: { guards: AuthGuards; uploads: Uploads; identity: IdentityApi },
): Router {
  const router = Router();
  const { guards, uploads, identity } = deps;
  router.use(guards.authenticate, guards.requireRole('customer', 'vendor', ...PROVIDER_ROLES));

  router.get('/', async (req, res) => {
    const userId = currentAuth(req).userId;
    const list = await service.list(userId);
    res.json({ data: await Promise.all(list.map((item) => toConversationView(identity, item, userId))) });
  });

  router.post('/', async (req, res) => {
    const auth = currentAuth(req);
    const input = schema.openSchema.parse(req.body);
    // Customers start shop chats; vendors only reply.
    if ('vendorId' in input && auth.role !== 'customer') {
      throw new ForbiddenError('role_required', 'Switch to your customer account to message a store.');
    }
    if (!('vendorId' in input) && auth.role === 'vendor') {
      throw new ForbiddenError('role_required', 'Stores reply to chats customers start.');
    }
    const conversation =
      'vendorId' in input
        ? await service.openShop(auth.userId, input.vendorId)
        : await service.open(auth.userId, partyOf(auth.role), input);
    const [item] = (await service.list(auth.userId)).filter(
      (entry) => entry.conversation.id === conversation.id,
    );
    res.json({ data: await toConversationView(identity, item!, auth.userId) });
  });

  router.post('/uploads', async (req, res) => {
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await service.beginUpload(currentAuth(req).userId, file) });
  });

  router.get('/:id/messages', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const cursor = schema.pageQuery.parse(req.query);
    const userId = currentAuth(req).userId;
    const { conversation, side, messages } = await service.page(userId, id, cursor);
    const data = await Promise.all(
      messages.map((message) => toMessageView(uploads, conversation, side, userId, message)),
    );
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
    const { conversation, side } = await service.get(userId, id);
    res.status(201).json({ data: await toMessageView(uploads, conversation, side, userId, message) });
  });

  router.post('/:id/read', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { messageId } = schema.readSchema.parse(req.body ?? {});
    await service.read(currentAuth(req).userId, id, messageId);
    res.status(204).end();
  });

  return router;
}
