import { Router } from 'express';
import { z } from 'zod';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { NotificationRepository } from '../domain/repositories.js';

const idParam = z.object({ id: z.uuid() });
const listQuery = z.object({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

// /notifications: the signed-in user's in-app notifications.
export function notificationRoutes(repo: NotificationRepository, guards: AuthGuards, clock: Clock): Router {
  const router = Router();
  router.use(guards.authenticate);

  router.get('/', async (req, res) => {
    const userId = currentAuth(req).userId;
    const { before, limit } = listQuery.parse(req.query);
    const [list, unread] = await Promise.all([repo.list(userId, limit, before), repo.unreadCount(userId)]);
    res.json({
      data: list.map((item) => ({
        id: item.id,
        type: item.type,
        title: item.title,
        body: item.body,
        data: item.data,
        read: item.readAt !== null,
        createdAt: item.createdAt,
      })),
      unread,
      nextBefore: list.length === limit ? list.at(-1)!.id : null,
    });
  });

  router.get('/unread-count', async (req, res) => {
    res.json({ data: { unread: await repo.unreadCount(currentAuth(req).userId) } });
  });

  router.post('/read-all', async (req, res) => {
    const marked = await repo.markAllRead(currentAuth(req).userId, clock.now());
    res.json({ data: { marked } });
  });

  router.post('/:id/read', async (req, res) => {
    const { id } = idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    // Marking one that's already read, or someone else's, changes nothing, so it answers the same way.
    await repo.markRead(userId, id, clock.now());
    res.status(204).end();
  });

  return router;
}
