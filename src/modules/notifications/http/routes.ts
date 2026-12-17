import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Live } from '../../../shared/live/index.js';
import type { AuthGuards } from '../../identity/index.js';
import { toNotificationView } from '../application/views.js';
import type { NotificationRepository } from '../domain/repositories.js';
import * as schema from './schemas.js';

// /notifications: the signed-in user's in-app notifications.
export function notificationRoutes(
  repo: NotificationRepository,
  guards: AuthGuards,
  clock: Clock,
  live: Live,
): Router {
  const router = Router();
  router.use(guards.authenticate);

  router.get('/', async (req, res) => {
    const userId = currentAuth(req).userId;
    const { before, limit } = schema.listQuery.parse(req.query);
    const [list, unread] = await Promise.all([repo.list(userId, limit, before), repo.unreadCount(userId)]);
    res.json({
      data: list.map(toNotificationView),
      unread,
      nextBefore: list.length === limit ? list.at(-1)!.id : null,
    });
  });

  router.get('/unread-count', async (req, res) => {
    res.json({ data: { unread: await repo.unreadCount(currentAuth(req).userId) } });
  });

  router.post('/read-all', async (req, res) => {
    const userId = currentAuth(req).userId;
    const marked = await repo.markAllRead(userId, clock.now());
    await live.signal('unread', [userId]);
    res.json({ data: { marked } });
  });

  router.post('/:id/read', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    // Marking one that's already read, or someone else's, changes nothing, so it answers the same way.
    if (await repo.markRead(userId, id, clock.now())) await live.signal('unread', [userId]);
    res.status(204).end();
  });

  return router;
}
