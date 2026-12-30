import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import { toStatementCsv } from '../../payments/index.js';
import type { AgenciesServices } from '../application/services.js';
import * as schema from './schemas.js';

// /agency/finance: the agency's money, read-only, for the owner and accountants.
export function financeRoutes(services: AgenciesServices, guards: AuthGuards): Router {
  const router = Router();
  const { access, finance, financeReport } = services;
  router.use(guards.authenticate, guards.requireRole('agency', 'agency_staff'));

  const allowed = (userId: string) => access.require(userId, 'view_finance');

  router.get('/earnings', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    const { days } = schema.earningsQuery.parse(req.query);
    res.json({ data: await finance.earnings(me, days) });
  });

  router.get('/statements', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    const { month, format } = schema.statementQuery.parse(req.query);
    const statement = await finance.statement(me, month);
    if (format === 'json') {
      res.json({ data: statement });
      return;
    }
    res.type('text/csv').attachment(`askmico-statement-${month}.csv`).send(toStatementCsv(statement.lines));
  });

  router.get('/summary', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    const window = financeReport.window(schema.financeWindowQuery.parse(req.query));
    res.json({ data: await financeReport.summary(me, window) });
  });

  router.get('/jobs', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    const window = financeReport.window(schema.financeWindowQuery.parse(req.query));
    res.json({ data: await financeReport.completedJobs(me, window) });
  });

  router.get('/export', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    const { month } = schema.financeExportQuery.parse(req.query);
    res
      .type('application/zip')
      .attachment(`askmico-${month}.zip`)
      .send(await financeReport.export(me, month));
  });

  router.get('/payouts', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    res.json({ data: await finance.payouts(me) });
  });

  router.get('/jobs/:jobId', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    const { jobId } = schema.jobParam.parse(req.params);
    res.json({ data: await finance.jobMoney(me, jobId) });
  });

  router.get('/notes', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    res.json({ data: await finance.notes(me) });
  });

  router.post('/notes', async (req, res) => {
    const me = await allowed(currentAuth(req).userId);
    res.status(201).json({ data: await finance.addNote(me, schema.noteSchema.parse(req.body)) });
  });

  return router;
}
