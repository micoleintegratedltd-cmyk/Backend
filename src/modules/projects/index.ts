import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createProjectsServices, type ProjectsDependencies } from './application/services.js';
import type { Project, ProjectAddress, RequestStatus } from './domain/project.js';
import { projectRoutes, requestRoutes } from './http/routes.js';
import './domain/events.js';

export { ATTACHMENT_UPLOAD } from './application/project-service.js';

export type ProjectSummary = Project;
export type { ProjectAddress, TimeSlot, ProjectBudget, RequestStatus } from './domain/project.js';

// What other modules can ask the projects module for.
export interface ProjectsApi {
  // The artisan accepts a request sent to them. Fails if it's already answered or the project moved on.
  acceptRequest(
    providerId: string,
    requestId: string,
  ): Promise<{ requestId: string; distanceKm: number | null; project: ProjectSummary }>;
  get(projectId: string): Promise<ProjectSummary | null>;
  // The exact street and point. Only share it once the customer and artisan have agreed the job.
  exactAddress(projectId: string): Promise<ProjectAddress | null>;
  attachments(
    projectId: string,
  ): Promise<{ id: string; kind: string; contentType: string; size: number; url: string }[]>;
  // The customer has paid this artisan, so every other request is closed.
  markHired(projectId: string, providerId: string): Promise<void>;
  // The hired artisan dropped out before work started, so the project can take other artisans again.
  reopen(projectId: string): Promise<void>;
  markCompleted(projectId: string): Promise<void>;
  // Where the request to this artisan stands, or null if the project never went to them.
  requestStatus(projectId: string, providerId: string): Promise<RequestStatus | null>;
  // How many requests are waiting for this artisan's answer.
  pendingRequests(providerId: string): Promise<number>;
  // Requests sent to the provider since the date, by where they stand now.
  leadCounts(providerId: string, since: Date): Promise<Record<RequestStatus, number>>;
}

export interface ProjectsModule {
  routes: RouteMount[];
  api: ProjectsApi;
}

export function createProjectsModule(deps: ProjectsDependencies & { guards: AuthGuards }): ProjectsModule {
  const services = createProjectsServices(deps);
  const repo = services.views.projects;
  const requests = services.views.requests;

  const api: ProjectsApi = {
    async acceptRequest(providerId, requestId) {
      const { request, project } = await services.requests.accept(providerId, requestId);
      return { requestId: request.id, distanceKm: request.distanceKm, project };
    },
    get: (projectId) => repo.find(projectId),
    exactAddress: (projectId) => repo.address(projectId),
    async attachments(projectId) {
      const files = await repo.attachments(projectId);
      return Promise.all(
        files.map(async (file) => ({
          id: file.id,
          kind: file.kind,
          contentType: file.contentType,
          size: file.size,
          url: await deps.uploads.downloadUrl(file.key),
        })),
      );
    },
    async markHired(projectId, providerId) {
      await deps.db.transaction(async () => {
        await repo.update(projectId, { status: 'hired', hiredProviderId: providerId });
        await requests.withdrawPending(projectId, []);
      });
    },
    async reopen(projectId) {
      const project = await repo.find(projectId);
      if (project?.status === 'hired')
        await repo.update(projectId, { status: 'open', hiredProviderId: null });
    },
    async markCompleted(projectId) {
      await repo.update(projectId, { status: 'completed' });
    },
    async requestStatus(projectId, providerId) {
      const list = await requests.listForProject(projectId);
      return list.find((request) => request.providerId === providerId)?.status ?? null;
    },
    async pendingRequests(providerId) {
      return (await requests.listForProvider(providerId, ['pending'], 1000)).length;
    },
    leadCounts: (providerId, since) => requests.countForProvider(providerId, since),
  };

  return {
    api,
    routes: [
      { path: '/projects', router: projectRoutes(services, deps.guards) },
      { path: '/artisans/me/requests', router: requestRoutes(services, deps.guards) },
    ],
  };
}
