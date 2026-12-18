import type {
  Attachment,
  DeclineReason,
  Project,
  ProjectAddress,
  ProjectRequest,
  ProjectStatus,
  RequestStatus,
} from './project.js';

export type NewProject = Omit<Project, 'id' | 'status' | 'matchRounds' | 'hiredProviderId' | 'createdAt'> & {
  address: ProjectAddress;
};

export type ProjectChanges = Partial<
  Pick<
    Project,
    | 'title'
    | 'description'
    | 'siteAccess'
    | 'preferredDate'
    | 'timeSlot'
    | 'budget'
    | 'status'
    | 'hiredProviderId'
    | 'matchRounds'
  >
>;

export interface ProjectRepository {
  create(project: NewProject, at: Date): Promise<Project>;
  find(projectId: string): Promise<Project | null>;
  lock(projectId: string): Promise<Project | null>;
  update(projectId: string, changes: ProjectChanges): Promise<Project>;
  listForCustomer(customerId: string, limit: number, statuses?: ProjectStatus[]): Promise<Project[]>;
  countForCustomer(customerId: string): Promise<number>;
  address(projectId: string): Promise<ProjectAddress | null>;
  addAttachments(
    projectId: string,
    files: Omit<Attachment, 'id' | 'projectId' | 'createdAt'>[],
    at: Date,
  ): Promise<void>;
  attachments(projectId: string): Promise<Attachment[]>;
  attachmentCounts(projectIds: string[]): Promise<Map<string, { photos: number; total: number }>>;
}

export interface RequestRepository {
  createMany(
    projectId: string,
    round: number,
    targets: { providerId: string; distanceKm: number | null }[],
    at: Date,
  ): Promise<ProjectRequest[]>;
  find(requestId: string): Promise<ProjectRequest | null>;
  lock(requestId: string): Promise<ProjectRequest | null>;
  listForProject(projectId: string): Promise<ProjectRequest[]>;
  listForProvider(providerId: string, statuses: RequestStatus[], limit: number): Promise<ProjectRequest[]>;
  respond(
    requestId: string,
    status: 'accepted' | 'declined',
    at: Date,
    reason?: { reason: DeclineReason; note: string | null },
  ): Promise<ProjectRequest>;
  markViewed(requestId: string, at: Date): Promise<void>;
  // Closes every pending request for the project, apart from the ones listed.
  withdrawPending(projectId: string, except: string[]): Promise<number>;
  countByStatus(projectIds: string[]): Promise<Map<string, Record<RequestStatus, number>>>;
  // Requests sent to the provider since the date, counted by where they stand now.
  countForProvider(providerId: string, since: Date): Promise<Record<RequestStatus, number>>;
}
