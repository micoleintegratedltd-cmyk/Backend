import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { ProjectsServices } from '../application/services.js';
import { toProjectSummary, toProjectView, toRequestCard, toRequestView } from '../application/views.js';
import * as schema from './schemas.js';

// /projects: a customer's projects.
export function projectRoutes(services: ProjectsServices, guards: AuthGuards): Router {
  const router = Router();
  const { projects, views } = services;
  router.use(guards.authenticate, guards.requireRole('customer'));

  router.get('/', async (req, res) => {
    const { tab } = schema.projectTab.parse(req.query);
    const list = await projects.list(currentAuth(req).userId, tab);
    const counts = await views.requests.countByStatus(list.map((project) => project.id));
    res.json({
      data: await Promise.all(
        list.map((project) => toProjectSummary(views, project, counts.get(project.id) ?? {})),
      ),
    });
  });

  router.post('/attachments/upload', async (req, res) => {
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await projects.beginUpload(currentAuth(req).userId, input) });
  });

  router.post('/', guards.unrestricted, async (req, res) => {
    const input = schema.createProjectSchema.parse(req.body);
    const project = await projects.create(currentAuth(req).userId, input);
    res.status(201).json({ data: await toProjectView(views, project) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toProjectView(views, await projects.get(currentAuth(req).userId, id)) });
  });

  router.patch('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const changes = schema.editProjectSchema.parse(req.body);
    res.json({
      data: await toProjectView(views, await projects.update(currentAuth(req).userId, id, changes)),
    });
  });

  router.post('/:id/rematch', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toProjectView(views, await projects.rematch(currentAuth(req).userId, id)) });
  });

  router.post('/:id/cancel', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await toProjectView(views, await projects.cancel(currentAuth(req).userId, id)) });
  });

  return router;
}

// /artisans/me/requests: projects sent to the signed-in artisan.
export function requestRoutes(services: ProjectsServices, guards: AuthGuards): Router {
  const router = Router();
  const { requests, views } = services;
  router.use(guards.authenticate, guards.requireProvider);

  router.get('/', async (req, res) => {
    const { status } = schema.requestFilter.parse(req.query);
    const list = await requests.list(
      currentAuth(req).userId,
      status === 'pending' ? ['pending'] : ['pending', 'accepted', 'declined', 'withdrawn'],
    );
    const projectIds = [...new Set(list.map((request) => request.projectId))];
    const [projects, files] = await Promise.all([
      Promise.all(projectIds.map((id) => views.projects.find(id))),
      views.projects.attachmentCounts(projectIds),
    ]);
    const byId = new Map(projects.flatMap((project) => (project ? [[project.id, project] as const] : [])));
    res.json({
      data: await Promise.all(
        list.map((request) =>
          toRequestCard(views, request, byId.get(request.projectId)!, files.get(request.projectId)),
        ),
      ),
    });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { request, project } = await requests.open(currentAuth(req).userId, id);
    res.json({ data: await toRequestView(views, request, project) });
  });

  router.post('/:id/decline', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason, note } = schema.declineSchema.parse(req.body);
    const request = await requests.decline(currentAuth(req).userId, id, reason, note ?? null);
    res.json({ data: { id: request.id, status: request.status } });
  });

  return router;
}
