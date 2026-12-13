import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import { projectNotOpen, requestClosed } from '../domain/errors.js';
import type { DeclineReason, Project, ProjectRequest, RequestStatus } from '../domain/project.js';
import type { ProjectRepository, RequestRepository } from '../domain/repositories.js';

// The artisan's side: the requests sent to them, and accepting or declining each one.
export class RequestService {
  constructor(
    private readonly db: Database,
    private readonly projects: ProjectRepository,
    private readonly requests: RequestRepository,
    private readonly events: EventBus,
    private readonly clock: Clock,
  ) {}

  list(providerId: string, statuses: RequestStatus[]): Promise<ProjectRequest[]> {
    return this.requests.listForProvider(providerId, statuses, 100);
  }

  // Opens one request and remembers that the artisan has seen it.
  async open(providerId: string, requestId: string): Promise<{ request: ProjectRequest; project: Project }> {
    const request = await this.requests.find(requestId);
    if (request?.providerId !== providerId) throw new NotFoundError('Request');
    const project = (await this.projects.find(request.projectId))!;
    await this.requests.markViewed(requestId, this.clock.now());
    return { request, project };
  }

  async decline(
    providerId: string,
    requestId: string,
    reason: DeclineReason,
    note: string | null,
  ): Promise<ProjectRequest> {
    return this.db.transaction(async () => {
      const request = await this.requests.lock(requestId);
      if (request?.providerId !== providerId) throw new NotFoundError('Request');
      if (request.status !== 'pending') throw requestClosed();
      const declined = await this.requests.respond(requestId, 'declined', this.clock.now(), { reason, note });
      const project = (await this.projects.find(request.projectId))!;
      await this.events.publish('projects.request_declined', {
        projectId: project.id,
        customerId: project.customerId,
        providerId,
        title: project.title,
      });
      return declined;
    });
  }

  // Accepts the request. The jobs module calls this inside its own transaction and opens the job.
  async accept(
    providerId: string,
    requestId: string,
  ): Promise<{ request: ProjectRequest; project: Project }> {
    return this.db.transaction(async () => {
      const request = await this.requests.lock(requestId);
      if (request?.providerId !== providerId) throw new NotFoundError('Request');
      if (request.status !== 'pending') throw requestClosed();
      const project = await this.projects.lock(request.projectId);
      if (project?.status !== 'open') throw projectNotOpen();
      const accepted = await this.requests.respond(requestId, 'accepted', this.clock.now());
      return { request: accepted, project };
    });
  }
}
