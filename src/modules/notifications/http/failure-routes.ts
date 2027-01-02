import { Router } from 'express';
import type { AuthGuards } from '../../identity/index.js';
import type { FailedDeliveries } from '../application/failed-deliveries.js';
import * as schema from './schemas.js';

// /admin/notifications/failures: email, SMS and push copies that could not be sent, grouped by notice and
// channel. Copies left out on purpose (quiet hours, the person's settings) never show here.
export function failureRoutes(failures: FailedDeliveries, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('support'));

  router.get('/', async (_req, res) => {
    res.json({ data: await failures.groups() });
  });

  // Sends up to 100 of the group's oldest failures again and says how it went.
  router.post('/retry', async (req, res) => {
    const { type, channel } = schema.failureGroupSchema.parse(req.body);
    res.json({ data: await failures.retry(type, channel) });
  });

  router.post('/dismiss', async (req, res) => {
    const { type, channel } = schema.failureGroupSchema.parse(req.body);
    res.json({ data: { dismissed: await failures.dismiss(type, channel) } });
  });

  return router;
}
