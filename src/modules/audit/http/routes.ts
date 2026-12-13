import { Router } from 'express';
import { z } from 'zod';
import type { DecisionLog } from '../../../shared/audit/index.js';
import type { AuthGuards } from '../../identity/index.js';

const filter = z.object({
  subjectId: z.uuid().optional(),
  adminId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// /admin/decisions: the signed record of what admins decided. Each entry says whether its signature still holds.
export function decisionRoutes(decisions: DecisionLog, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/', async (req, res) => {
    res.json({ data: await decisions.list(filter.parse(req.query)) });
  });

  return router;
}
