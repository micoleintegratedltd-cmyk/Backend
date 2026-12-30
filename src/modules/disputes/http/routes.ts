import { Router } from 'express';
import { nextCursor, partyOf, PROVIDER_ROLES } from '../../../shared/kernel/index.js';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { CaseAdminService } from '../application/case-admin-service.js';
import type { CaseService } from '../application/case-service.js';
import type { ReportActionService } from '../application/report-action-service.js';
import {
  toAdminCaseRow,
  toAdminCaseView,
  toCaseSummary,
  toCaseView,
  type AdminViewDeps,
} from '../application/views.js';
import type { CaseRepository } from '../domain/repositories.js';
import * as schema from './schemas.js';

interface Deps {
  service: CaseService;
  cases: CaseRepository;
  uploads: Uploads;
  guards: AuthGuards;
}

interface AdminDeps {
  admin: CaseAdminService;
  actions: ReportActionService;
  views: AdminViewDeps;
  guards: AuthGuards;
}

// /disputes: a customer's disputes and extra-money reports, and a provider's disputes.
export function caseRoutes({ service, cases, uploads, guards }: Deps): Router {
  const router = Router();
  const customer = guards.requireRole('customer');
  router.use(guards.authenticate);

  const show = async (userId: string, caseId: string) => {
    const { item, party } = await service.get(userId, caseId);
    return toCaseView(cases, uploads, item, party);
  };

  router.get('/', async (req, res) => {
    const auth = currentAuth(req);
    const list = await service.list(auth.userId, partyOf(auth.role));
    res.json({ data: list.map(toCaseSummary) });
  });

  router.post('/uploads', async (req, res) => {
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await service.beginUpload(currentAuth(req).userId, file) });
  });

  // Customers and providers both raise disputes; the active role says which side the caller is on.
  router.post('/', guards.requireRole('customer', ...PROVIDER_ROLES), async (req, res) => {
    const auth = currentAuth(req);
    const input = schema.disputeSchema.parse(req.body);
    const item = await service.openDispute(auth.userId, partyOf(auth.role), input);
    res.status(201).json({ data: await show(auth.userId, item.id) });
  });

  router.post('/reports', customer, async (req, res) => {
    const userId = currentAuth(req).userId;
    const item = await service.reportExtraMoney(userId, schema.reportSchema.parse(req.body));
    res.status(201).json({ data: await show(userId, item.id) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await show(currentAuth(req).userId, id) });
  });

  // The side that didn't raise the dispute answers it.
  router.post('/:id/respond', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await service.respond(userId, id, schema.respondSchema.parse(req.body));
    res.json({ data: await show(userId, id) });
  });

  router.post('/:id/withdraw', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    const { note } = schema.withdrawSchema.parse(req.body);
    await service.withdraw(userId, id, note);
    res.json({ data: await show(userId, id) });
  });

  router.post('/:id/updates', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const userId = currentAuth(req).userId;
    await service.addUpdate(userId, id, schema.updateSchema.parse(req.body));
    res.status(201).json({ data: await show(userId, id) });
  });

  return router;
}

// /admin/disputes: AskMico's queue of disputes and extra-money reports.
export function adminCaseRoutes({ admin, actions, views, guards }: AdminDeps): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('disputes'));
  const show = async (caseId: string) => toAdminCaseView(views, await admin.get(caseId));

  router.get('/', async (req, res) => {
    const { cursor, owner, ...filter } = schema.adminFilter.parse(req.query);
    const ownerId = owner === 'me' ? currentAuth(req).userId : owner === 'none' ? null : owner;
    const list = await admin.list({ ...filter, ownerId, before: cursor });
    res.json({ data: list.map(toAdminCaseRow), nextCursor: nextCursor(list, filter.limit) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await show(id) });
  });

  router.post('/:id/notes', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { note } = schema.noteSchema.parse(req.body);
    await admin.note(currentAuth(req).userId, id, note);
    res.status(201).json({ data: await show(id) });
  });

  // Null takes the case off its owner.
  router.put('/:id/owner', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { ownerId } = schema.ownerSchema.parse(req.body);
    await admin.assign(currentAuth(req).userId, id, ownerId);
    res.json({ data: await show(id) });
  });

  router.post('/:id/evidence-requests', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.evidenceRequestSchema.parse(req.body);
    await admin.requestEvidence(currentAuth(req).userId, id, input);
    res.status(201).json({ data: await show(id) });
  });

  // Extra-money reports: the agency staff member it is about, contacting the provider, and the actions.
  router.put('/:id/staff-member', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { staffMemberId } = schema.staffMemberSchema.parse(req.body);
    await actions.setStaffMember(currentAuth(req).userId, id, staffMemberId);
    res.json({ data: await show(id) });
  });

  router.post('/:id/contact', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.contactSchema.parse(req.body);
    await actions.contact(currentAuth(req).userId, id, input);
    res.json({ data: await show(id) });
  });

  router.post('/:id/actions', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.actionSchema.parse(req.body);
    await actions.act(currentAuth(req).userId, id, input);
    res.json({ data: await show(id) });
  });

  router.post('/:id/decide', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.decideSchema.parse(req.body);
    await admin.decide(currentAuth(req).userId, id, input);
    res.json({ data: await show(id) });
  });

  return router;
}
