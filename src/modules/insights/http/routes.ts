import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { ReportService } from '../application/report-service.js';
import * as schema from './schemas.js';

// /insights/me: the business's reports. Premium and Plus only; Free gets plan_required.
export function insightRoutes(reports: ReportService, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('sme', 'agency'));

  router.get('/', async (req, res) => {
    const { days } = schema.reportQuery.parse(req.query);
    res.json({ data: await reports.report(currentAuth(req).userId, days) });
  });

  return router;
}
