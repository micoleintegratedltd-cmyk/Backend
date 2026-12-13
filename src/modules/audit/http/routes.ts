import { Router } from 'express';
import type { DecisionLog } from '../../../shared/audit/index.js';
import type { AuthGuards } from '../../identity/index.js';
import * as schema from './schemas.js';

// /admin/decisions: the signed record of what admins decided. Each entry says whether its signature still holds.
export function decisionRoutes(decisions: DecisionLog, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/', async (req, res) => {
    res.json({ data: await decisions.list(schema.decisionFilter.parse(req.query)) });
  });

  return router;
}
