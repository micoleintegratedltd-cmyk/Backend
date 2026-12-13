import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { DiscoveryApi } from '../../discovery/index.js';
import {
  addressRequired,
  projectNotOpen,
  providerUnavailable,
  rematchNotAllowed,
  setupIncomplete,
  tooManyAttachments,
} from '../domain/errors.js';
import {
  attachmentKind,
  MATCH_SIZE,
  MAX_ATTACHMENTS,
  PROJECT_TABS,
  type Project,
  type ProjectBudget,
  type ProjectTab,
  type TimeSlot,
} from '../domain/project.js';
import type { ProjectRepository, RequestRepository } from '../domain/repositories.js';

export const ATTACHMENT_UPLOAD: UploadKind = {
  prefix: 'projects/attachments',
  maxBytes: 50 * 1024 * 1024,
  contentTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'video/mp4',
    'audio/mp4',
    'audio/mpeg',
    'audio/webm',
    'audio/ogg',
  ],
};

export interface ProjectInput {
  categoryId: string;
  serviceId?: string | null;
  title?: string | null;
  description: string;
  siteAccess?: string | null;
  preferredDate?: string | null;
  timeSlot?: TimeSlot;
  budget?: ProjectBudget;
  addressId?: string | null;
  // Set to send the project to one artisan instead of the best matches.
  providerId?: string | null;
  attachments?: { key: string; durationSeconds?: number | null }[];
}

export type ProjectEdit = Partial<
  Pick<Project, 'title' | 'description' | 'siteAccess' | 'preferredDate' | 'timeSlot' | 'budget'>
>;

export interface ProjectServiceDeps {
  db: Database;
  projects: ProjectRepository;
  requests: RequestRepository;
  uploads: Uploads;
  customers: CustomersApi;
  catalog: CatalogApi;
  discovery: DiscoveryApi;
  events: EventBus;
  clock: Clock;
}

// The customer's side of a project: posting it, sending it to artisans, editing and cancelling it.
export class ProjectService {
  constructor(private readonly deps: ProjectServiceDeps) {}

  beginUpload(customerId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(ATTACHMENT_UPLOAD, customerId, file);
  }

  // Posts the project and sends it to the 4 best artisans nearby, or to the one artisan the customer picked.
  async create(customerId: string, input: ProjectInput): Promise<Project> {
    const { db, projects, requests, uploads, customers, catalog, discovery, clock } = this.deps;
    if (!(await customers.isReadyToPost(customerId))) throw setupIncomplete();
    const files = input.attachments ?? [];
    if (files.length > MAX_ATTACHMENTS) throw tooManyAttachments();

    const selection = input.serviceId
      ? await catalog.resolveSelection(input.categoryId, [input.serviceId])
      : { category: (await catalog.resolveCategories([input.categoryId]))[0]!, services: [] };
    const address = await customers.getAddress(customerId, input.addressId ?? null);
    if (!address) throw addressRequired();
    const confirmed = await Promise.all(
      files.map(async (file) => ({
        upload: await uploads.confirm(ATTACHMENT_UPLOAD, customerId, file.key),
        durationSeconds: file.durationSeconds ?? null,
      })),
    );

    const direct = input.providerId
      ? (await discovery.cards([input.providerId], address.coordinates))[0]
      : undefined;
    if (input.providerId && !direct) throw providerUnavailable();

    return db.transaction(async () => {
      let project = await projects.create(
        {
          customerId,
          kind: direct ? 'direct' : 'posted',
          categoryId: selection.category.id,
          serviceId: selection.services[0]?.id ?? null,
          title: input.title?.trim() || selection.services[0]?.name || selection.category.name,
          description: input.description,
          siteAccess: input.siteAccess ?? null,
          preferredDate: input.preferredDate ?? null,
          timeSlot: input.timeSlot ?? 'flexible',
          budget: input.budget ?? 'open',
          state: address.state,
          area: address.area,
          approxPoint: null,
          address,
        },
        clock.now(),
      );
      await projects.addAttachments(
        project.id,
        confirmed.map(({ upload, durationSeconds }) => ({
          kind: attachmentKind(upload.contentType),
          key: upload.key,
          contentType: upload.contentType,
          size: upload.size,
          durationSeconds,
        })),
        clock.now(),
      );
      if (direct) {
        await requests.createMany(
          project.id,
          1,
          [{ providerId: direct.id, distanceKm: direct.distanceKm }],
          clock.now(),
        );
        project = await projects.update(project.id, { matchRounds: 1 });
        await this.announce(project, [direct.id]);
        return project;
      }
      return this.sendToMatches(project, []);
    });
  }

  // Sends the project to the next 4 best artisans, skipping everyone it was already sent to. Artisans who
  // haven't answered yet are taken off it.
  async rematch(customerId: string, projectId: string): Promise<Project> {
    const { db, projects, requests } = this.deps;
    return db.transaction(async () => {
      const project = await projects.lock(projectId);
      if (project?.customerId !== customerId) throw new NotFoundError('Project');
      if (project.kind !== 'posted' || project.status !== 'open') throw rematchNotAllowed();
      const seen = (await requests.listForProject(projectId)).map((request) => request.providerId);
      await requests.withdrawPending(projectId, []);
      return this.sendToMatches(project, seen);
    });
  }

  async get(customerId: string, projectId: string): Promise<Project> {
    const project = await this.deps.projects.find(projectId);
    if (project?.customerId !== customerId) throw new NotFoundError('Project');
    return project;
  }

  list(customerId: string, tab: ProjectTab = 'all'): Promise<Project[]> {
    const statuses = PROJECT_TABS[tab];
    return this.deps.projects.listForCustomer(customerId, 100, statuses ? [...statuses] : undefined);
  }

  async update(customerId: string, projectId: string, changes: ProjectEdit): Promise<Project> {
    const { db, projects } = this.deps;
    return db.transaction(async () => {
      const project = await projects.lock(projectId);
      if (project?.customerId !== customerId) throw new NotFoundError('Project');
      if (project.status !== 'open') throw projectNotOpen();
      return projects.update(projectId, changes);
    });
  }

  // Cancels the project and takes it off every artisan's list. The jobs module refuses if money is held.
  async cancel(customerId: string, projectId: string): Promise<Project> {
    const { db, projects, requests, events } = this.deps;
    return db.transaction(async () => {
      const project = await projects.lock(projectId);
      if (project?.customerId !== customerId) throw new NotFoundError('Project');
      if (project.status === 'cancelled' || project.status === 'completed') throw projectNotOpen();
      await requests.withdrawPending(projectId, []);
      const cancelled = await projects.update(projectId, { status: 'cancelled' });
      await events.publish('projects.cancelled', { projectId, customerId });
      return cancelled;
    });
  }

  private async sendToMatches(project: Project, exclude: string[]): Promise<Project> {
    const { projects, requests, discovery, clock } = this.deps;
    const matches = await discovery.match({
      categoryId: project.categoryId,
      serviceId: project.serviceId,
      point: project.approxPoint,
      state: project.state,
      exclude,
      limit: MATCH_SIZE,
    });
    const round = project.matchRounds + 1;
    await requests.createMany(project.id, round, matches, clock.now());
    const updated = await projects.update(project.id, { matchRounds: round });
    await this.announce(
      updated,
      matches.map((match) => match.providerId),
    );
    return updated;
  }

  private async announce(project: Project, providerIds: string[]): Promise<void> {
    if (providerIds.length === 0) return;
    await this.deps.events.publish('projects.requests_sent', {
      projectId: project.id,
      customerId: project.customerId,
      title: project.title,
      providerIds,
    });
  }
}
