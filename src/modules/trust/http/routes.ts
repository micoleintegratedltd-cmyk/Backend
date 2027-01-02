import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { nextCursor } from '../../../shared/kernel/index.js';
import type { AuthGuards, IdentityApi } from '../../identity/index.js';
import type { TrustCaseService } from '../application/case-service.js';
import type { ReportService } from '../application/report-service.js';
import type { ReportTargets } from '../application/targets.js';
import { namesFrom, toCaseDetails, toCaseRows } from '../application/views.js';
import * as schema from './schemas.js';

// /reports: anyone signed in can report a message, review, listing or account to AskMico.
export function reportRoutes(reports: ReportService, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate);

  // Reporting the same thing twice answers already_reported. The reporter is never shown to the other side.
  router.post('/', async (req, res) => {
    const input = schema.reportSchema.parse(req.body);
    const report = await reports.report(currentAuth(req).userId, input);
    res.status(201).json({
      data: {
        id: report.id,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: report.reason,
        createdAt: report.createdAt,
      },
    });
  });

  return router;
}

// /admin/trust: the trust and safety queue. Reported messages and reported content are the message and
// content tabs of the same queue.
export function adminTrustRoutes(
  service: TrustCaseService,
  deps: { guards: AuthGuards; identity: IdentityApi; targets: ReportTargets },
): Router {
  const router = Router();
  const { guards, identity, targets } = deps;
  router.use(guards.authenticate, guards.requireAdmin('trust'));

  // Cases, most recent activity first, a page at a time.
  router.get('/cases', async (req, res) => {
    const { cursor, ...query } = schema.caseQuery.parse(req.query);
    const list = await service.list({ ...query, before: cursor });
    res.json({
      data: await toCaseRows(targets, namesFrom(identity), list),
      nextCursor: nextCursor(
        list.map((item) => item.trustCase),
        query.limit,
        (trustCase) => trustCase.updatedAt,
      ),
    });
  });

  // How many cases are not yet closed in each tab.
  router.get('/counts', async (_req, res) => {
    res.json({ data: await service.counts() });
  });

  router.get('/cases/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toCaseDetails(identity, await service.details(id)) });
  });

  // dismiss, watch (flag and keep watching), restrict, remove_content or escalate. Everything but watch and
  // escalate closes the case. remove_content hides a review, blanks a message or takes a listing down; for
  // accounts and fraud alerts it answers content_not_removable.
  router.post('/cases/:id/actions', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.actionSchema.parse(req.body);
    await service.act(currentAuth(req).userId, id, input);
    res.json({ data: await toCaseDetails(identity, await service.details(id)) });
  });

  return router;
}
