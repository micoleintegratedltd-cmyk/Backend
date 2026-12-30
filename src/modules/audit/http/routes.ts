import { Router } from 'express';
import type { DecisionLog } from '../../../shared/audit/index.js';
import { nextCursor } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import * as schema from './schemas.js';

// /admin/decisions: the signed record of what admins decided. Each entry says whether its signature still holds.
export function decisionRoutes(decisions: DecisionLog, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('decisions'));

  router.get('/', async (req, res) => {
    const { cursor, ...filter } = schema.decisionFilter.parse(req.query);
    const list = await decisions.list({ ...filter, before: cursor });
    res.json({ data: list, nextCursor: nextCursor(list, filter.limit) });
  });

  return router;
}
