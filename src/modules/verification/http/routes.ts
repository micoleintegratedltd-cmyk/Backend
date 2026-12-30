import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { nextCursor } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import { subjectTypeForRoles } from '../domain/case.js';
import { notApplicant } from '../domain/errors.js';
import type { VerificationServices } from '../application/services.js';
import { toApplicantView, toCaseRow, toCaseView } from '../application/views.js';
import * as schema from './schemas.js';

// /verification/me: the provider's own verification. Businesses upload documents and apply here; artisans
// apply through their application and use this to see the case and answer the officer's visit time.
export function applicantRoutes(services: VerificationServices, guards: AuthGuards): Router {
  const router = Router();
  const { applicants } = services;
  router.use(guards.authenticate, guards.requireRole('artisan', 'sme', 'agency', 'vendor'));

  const send = async (userId: string, role: string | null) => {
    const verification = await applicants.current(userId);
    const [documents, entries] = verification
      ? await Promise.all([applicants.documents(verification), services.cases.listEntries(verification.id)])
      : [[], []];
    const type = verification?.subjectType ?? subjectTypeForRoles(role ? [role] : []);
    const required = type ? await services.subjects.requiredDocuments(type, userId) : [];
    return toApplicantView(services, verification, documents, entries, required);
  };

  // Only businesses upload documents to the case; artisans send theirs with their application.
  const business = (role: string | null) => {
    const type = subjectTypeForRoles(role ? [role] : []);
    if (!type) throw notApplicant();
    return type;
  };

  router.get('/', async (req, res) => {
    res.json({ data: await send(currentAuth(req).userId, currentAuth(req).role) });
  });

  router.post('/documents/upload', async (req, res) => {
    const auth = currentAuth(req);
    business(auth.role);
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await applicants.beginUpload(auth.userId, input) });
  });

  router.post('/documents', async (req, res) => {
    const auth = currentAuth(req);
    const type = business(auth.role);
    const input = schema.documentSchema.parse(req.body);
    await applicants.addDocument(auth.userId, type, input);
    res.status(201).json({ data: await send(auth.userId, auth.role) });
  });

  router.delete('/documents/:id', async (req, res) => {
    const auth = currentAuth(req);
    business(auth.role);
    const { id } = schema.idParam.parse(req.params);
    await applicants.removeDocument(auth.userId, id);
    res.status(204).end();
  });

  router.put('/details', async (req, res) => {
    const auth = currentAuth(req);
    const type = business(auth.role);
    const details = schema.detailsSchema.parse(req.body);
    await applicants.setDetails(auth.userId, type, details);
    res.json({ data: await send(auth.userId, auth.role) });
  });

  router.post('/submit', async (req, res) => {
    const auth = currentAuth(req);
    business(auth.role);
    await applicants.submit(auth.userId);
    res.json({ data: await send(auth.userId, auth.role) });
  });

  router.post('/visit/confirm', async (req, res) => {
    const auth = currentAuth(req);
    await applicants.confirmVisit(auth.userId);
    res.json({ data: await send(auth.userId, auth.role) });
  });

  router.post('/visit/reschedule', async (req, res) => {
    const auth = currentAuth(req);
    const { note } = schema.visitReplySchema.parse(req.body);
    await applicants.askForAnotherTime(auth.userId, note);
    res.json({ data: await send(auth.userId, auth.role) });
  });

  return router;
}

// /admin/verification: the verification queue, cases, officers and decisions.
export function adminVerificationRoutes(services: VerificationServices, guards: AuthGuards): Router {
  const router = Router();
  const { triage, decisions, officerAdmin, subjects, cases } = services;
  router.use(guards.authenticate, guards.requireAdmin('providers'));

  const caseView = async (caseId: string) => {
    const verification = await triage.get(caseId);
    const [subject, documents, evidence, entries] = await Promise.all([
      subjects.describe(verification),
      cases.listDocuments(caseId),
      cases.listEvidence(caseId),
      cases.listEntries(caseId),
    ]);
    return toCaseView(services, verification, subject, documents, evidence, entries);
  };

  router.get('/cases', async (req, res) => {
    const { status, cursor, limit } = schema.caseListQuery.parse(req.query);
    const list = await cases.list({ statuses: status ? [status] : undefined, before: cursor, limit });
    const counts = await cases.countByStatus();
    res.json({
      data: await Promise.all(
        list.map(async (verification) =>
          toCaseRow(services, verification, await subjects.describe(verification)),
        ),
      ),
      counts: Object.fromEntries(counts),
      nextCursor: nextCursor(list, limit, (row) => row.updatedAt),
    });
  });

  router.get('/cases/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await caseView(id) });
  });

  router.post('/cases/:id/documents/:documentId/review', async (req, res) => {
    const { id, documentId } = schema.documentParams.parse(req.params);
    const review = schema.documentReviewSchema.parse(req.body);
    await triage.reviewDocument(currentAuth(req).userId, id, documentId, review);
    res.json({ data: await caseView(id) });
  });

  router.post('/cases/:id/field-check', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { needed } = schema.fieldCheckSchema.parse(req.body);
    await triage.setFieldCheck(currentAuth(req).userId, id, needed);
    res.json({ data: await caseView(id) });
  });

  router.post('/cases/:id/assign', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { officerId, instructions } = schema.assignSchema.parse(req.body);
    await triage.assign(currentAuth(req).userId, id, officerId, instructions);
    res.json({ data: await caseView(id) });
  });

  router.post('/cases/:id/answers', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { body } = schema.noteSchema.parse(req.body);
    await triage.answer(currentAuth(req).userId, id, body);
    res.status(201).json({ data: await caseView(id) });
  });

  router.post('/cases/:id/resume', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { body } = schema.optionalNoteSchema.parse(req.body);
    await triage.resume(currentAuth(req).userId, id, body);
    res.json({ data: await caseView(id) });
  });

  router.post('/cases/:id/rework', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { body, days } = schema.reworkSchema.parse(req.body);
    await triage.requestRework(currentAuth(req).userId, id, body, days);
    res.json({ data: await caseView(id) });
  });

  router.post('/cases/:id/decision', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { decision, reason } = schema.decisionSchema.parse(req.body);
    await decisions.decide(currentAuth(req).userId, id, decision, reason);
    res.json({ data: await caseView(id) });
  });

  router.get('/officers', async (_req, res) => {
    const list = await officerAdmin.list();
    res.json({
      data: await Promise.all(
        list.map(async ({ officer, activeCases }) => ({
          ...officer,
          name: (await services.identity.getUser(officer.userId))?.fullName ?? null,
          activeCases,
          atCapacity: activeCases >= officer.capacity,
        })),
      ),
    });
  });

  router.post('/officers', async (req, res) => {
    const { email, ...input } = schema.newOfficerSchema.parse(req.body);
    res.status(201).json({ data: await officerAdmin.add(currentAuth(req).userId, email, input) });
  });

  router.patch('/officers/:userId', async (req, res) => {
    const { userId } = schema.userIdParam.parse(req.params);
    const input = schema.officerUpdateSchema.parse(req.body);
    res.json({ data: await officerAdmin.update(currentAuth(req).userId, userId, input) });
  });

  return router;
}

// /officer: the field officer's app. Officers see only the cases assigned to them.
export function officerRoutes(services: VerificationServices, guards: AuthGuards): Router {
  const router = Router();
  const { officers, subjects, cases } = services;
  router.use(guards.authenticate, guards.requireRole('field_verifier'));

  const caseView = async (officerId: string, caseId: string) => {
    const verification = await officers.get(officerId, caseId);
    const [subject, documents, evidence, entries] = await Promise.all([
      subjects.describe(verification),
      cases.listDocuments(caseId),
      cases.listEvidence(caseId),
      cases.listEntries(caseId),
    ]);
    return toCaseView(services, verification, subject, documents, evidence, entries);
  };
  const rows = (list: Awaited<ReturnType<typeof officers.list>>) =>
    Promise.all(
      list.map(async (verification) =>
        toCaseRow(services, verification, await subjects.describe(verification)),
      ),
    );

  router.get('/dashboard', async (req, res) => {
    const board = await officers.dashboard(currentAuth(req).userId);
    res.json({
      data: {
        counts: board.counts,
        upcomingVisits: await rows(board.upcomingVisits),
        needsAttention: await rows(board.needsAttention),
      },
    });
  });

  router.get('/cases', async (req, res) => {
    const { group } = schema.officerListQuery.parse(req.query);
    res.json({ data: await rows(await officers.list(currentAuth(req).userId, group)) });
  });

  router.get('/cases/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await caseView(currentAuth(req).userId, id) });
  });

  router.get('/cases/:id/visit-slots', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const slots = await officers.visitSlots(currentAuth(req).userId, id);
    res.json({ data: { timezone: 'Africa/Lagos', slots } });
  });

  router.post('/cases/:id/questions', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { body } = schema.noteSchema.parse(req.body);
    await officers.ask(currentAuth(req).userId, id, body);
    res.status(201).json({ data: await caseView(currentAuth(req).userId, id) });
  });

  router.post('/cases/:id/concerns', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const concern = schema.concernSchema.parse(req.body);
    await officers.reportConcern(currentAuth(req).userId, id, concern);
    res.json({ data: await caseView(currentAuth(req).userId, id) });
  });

  router.post('/cases/:id/visit', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const visit = schema.visitPlanSchema.parse(req.body);
    await officers.planVisit(currentAuth(req).userId, id, visit);
    res.json({ data: await caseView(currentAuth(req).userId, id) });
  });

  router.post('/cases/:id/visit/start', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const arrival = schema.arrivalSchema.parse(req.body);
    await officers.startVisit(currentAuth(req).userId, id, arrival);
    res.json({ data: await caseView(currentAuth(req).userId, id) });
  });

  router.put('/cases/:id/findings', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const findings = schema.findingsSchema.parse(req.body);
    await officers.saveFindings(currentAuth(req).userId, id, findings);
    res.json({ data: await caseView(currentAuth(req).userId, id) });
  });

  router.post('/cases/:id/evidence/upload', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await officers.beginEvidenceUpload(currentAuth(req).userId, id, input) });
  });

  router.post('/cases/:id/evidence', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.evidenceSchema.parse(req.body);
    const file = await officers.addEvidence(currentAuth(req).userId, id, input);
    res.status(201).json({ data: { id: file.id, label: file.label, url: await officers.fileUrl(file.key) } });
  });

  router.delete('/cases/:id/evidence/:evidenceId', async (req, res) => {
    const { id, evidenceId } = schema.evidenceParams.parse(req.params);
    await officers.removeEvidence(currentAuth(req).userId, id, evidenceId);
    res.status(204).end();
  });

  router.post('/cases/:id/submit', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { finding, title } = schema.submitSchema.parse(req.body);
    await officers.submit(currentAuth(req).userId, id, { finding, title });
    res.json({ data: await caseView(currentAuth(req).userId, id) });
  });

  return router;
}
