import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { approximate, newId, type GeoPoint } from '../../../shared/kernel/index.js';
import type {
  Project as ProjectRow,
  ProjectRequest as RequestRow,
} from '../../../generated/prisma/client.js';
import type {
  Attachment,
  DeclineReason,
  Project,
  ProjectAddress,
  ProjectRequest,
  ProjectStatus,
  RequestStatus,
} from '../domain/project.js';
import type {
  NewProject,
  ProjectChanges,
  ProjectRepository,
  RequestRepository,
} from '../domain/repositories.js';

const LINE = 'projects.projects.line';
const LANDMARK = 'projects.projects.landmark';
const COORDINATES = 'projects.projects.coordinates';

const toDate = (value: string | null | undefined) =>
  value ? new Date(`${value}T00:00:00Z`) : value === null ? null : undefined;

const toProject = (row: ProjectRow): Project => ({
  id: row.id,
  customerId: row.customerId,
  kind: row.kind,
  status: row.status,
  categoryId: row.categoryId,
  serviceId: row.serviceId,
  title: row.title,
  description: row.description,
  siteAccess: row.siteAccess,
  preferredDate: row.preferredDate ? row.preferredDate.toISOString().slice(0, 10) : null,
  timeSlot: row.timeSlot,
  budget: row.budget,
  state: row.state,
  area: row.area,
  approxPoint:
    row.approxLatitude !== null && row.approxLongitude !== null
      ? { latitude: row.approxLatitude, longitude: row.approxLongitude }
      : null,
  matchRounds: row.matchRounds,
  hiredProviderId: row.hiredProviderId,
  createdAt: row.createdAt,
});

// Projects and their files. The exact street and point are encrypted and tied to the project's row.
export class PrismaProjectRepository implements ProjectRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async create(project: NewProject, at: Date): Promise<Project> {
    const id = newId();
    const { address, approxPoint, preferredDate, ...rest } = project;
    const exact = address.coordinates;
    const rough: GeoPoint | null = exact ? approximate(exact) : approxPoint;
    const row = await this.db.client.project.create({
      data: {
        ...rest,
        id,
        preferredDate: toDate(preferredDate) ?? null,
        approxLatitude: rough?.latitude ?? null,
        approxLongitude: rough?.longitude ?? null,
        lineCipher: this.cipher.encrypt(address.line, fieldContext(LINE, id)),
        landmarkCipher: this.cipher.encryptNullable(address.landmark, fieldContext(LANDMARK, id)),
        coordinatesCipher: this.cipher.encryptNullable(
          exact ? JSON.stringify(exact) : null,
          fieldContext(COORDINATES, id),
        ),
        createdAt: at,
      },
    });
    return toProject(row);
  }

  async find(projectId: string): Promise<Project | null> {
    const row = await this.db.client.project.findUnique({ where: { id: projectId } });
    return row ? toProject(row) : null;
  }

  async lock(projectId: string): Promise<Project | null> {
    await this.db.client.$queryRaw`SELECT id FROM projects.projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    return this.find(projectId);
  }

  async update(projectId: string, changes: ProjectChanges): Promise<Project> {
    const { preferredDate, ...rest } = changes;
    const row = await this.db.client.project.update({
      where: { id: projectId },
      data: { ...rest, ...(preferredDate !== undefined ? { preferredDate: toDate(preferredDate) } : {}) },
    });
    return toProject(row);
  }

  async listForCustomer(customerId: string, limit: number, statuses?: ProjectStatus[]): Promise<Project[]> {
    const rows = await this.db.client.project.findMany({
      where: { customerId, status: statuses ? { in: statuses } : undefined },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toProject);
  }

  countForCustomer(customerId: string): Promise<number> {
    return this.db.client.project.count({ where: { customerId } });
  }

  async address(projectId: string): Promise<ProjectAddress | null> {
    const row = await this.db.client.project.findUnique({ where: { id: projectId } });
    if (!row) return null;
    const coordinates = this.cipher.decryptNullable(row.coordinatesCipher, fieldContext(COORDINATES, row.id));
    return {
      state: row.state,
      area: row.area,
      line: this.cipher.decrypt(row.lineCipher, fieldContext(LINE, row.id)),
      landmark: this.cipher.decryptNullable(row.landmarkCipher, fieldContext(LANDMARK, row.id)),
      coordinates: coordinates ? (JSON.parse(coordinates) as GeoPoint) : null,
    };
  }

  async addAttachments(
    projectId: string,
    files: Omit<Attachment, 'id' | 'projectId' | 'createdAt'>[],
    at: Date,
  ): Promise<void> {
    if (files.length === 0) return;
    await this.db.client.projectAttachment.createMany({
      data: files.map((file) => ({ ...file, id: newId(), projectId, createdAt: at })),
    });
  }

  attachments(projectId: string): Promise<Attachment[]> {
    return this.db.client.projectAttachment.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
  }

  async attachmentCounts(projectIds: string[]) {
    const rows = await this.db.client.projectAttachment.groupBy({
      by: ['projectId', 'kind'],
      _count: { _all: true },
      where: { projectId: { in: projectIds } },
    });
    const counts = new Map<string, { photos: number; total: number }>();
    for (const row of rows) {
      const entry = counts.get(row.projectId) ?? { photos: 0, total: 0 };
      entry.total += row._count._all;
      if (row.kind === 'photo') entry.photos += row._count._all;
      counts.set(row.projectId, entry);
    }
    return counts;
  }
}

const toRequest = (row: RequestRow): ProjectRequest => row;

export class PrismaRequestRepository implements RequestRepository {
  constructor(private readonly db: Database) {}

  async countForProvider(providerId: string, since: Date): Promise<Record<RequestStatus, number>> {
    const rows = await this.db.client.projectRequest.groupBy({
      by: ['status'],
      _count: { _all: true },
      where: { providerId, createdAt: { gte: since } },
    });
    const counts: Record<RequestStatus, number> = { pending: 0, accepted: 0, declined: 0, withdrawn: 0 };
    for (const row of rows) counts[row.status] = row._count._all;
    return counts;
  }

  async createMany(
    projectId: string,
    round: number,
    targets: { providerId: string; distanceKm: number | null }[],
    at: Date,
  ): Promise<ProjectRequest[]> {
    const data = targets.map((target) => ({ id: newId(), projectId, round, createdAt: at, ...target }));
    if (data.length === 0) return [];
    await this.db.client.projectRequest.createMany({ data, skipDuplicates: true });
    const rows = await this.db.client.projectRequest.findMany({
      where: { id: { in: data.map((d) => d.id) } },
    });
    return rows.map(toRequest);
  }

  async find(requestId: string): Promise<ProjectRequest | null> {
    const row = await this.db.client.projectRequest.findUnique({ where: { id: requestId } });
    return row ? toRequest(row) : null;
  }

  async lock(requestId: string): Promise<ProjectRequest | null> {
    await this.db.client.$queryRaw`SELECT id FROM projects.requests WHERE id = ${requestId}::uuid FOR UPDATE`;
    return this.find(requestId);
  }

  async listForProject(projectId: string): Promise<ProjectRequest[]> {
    const rows = await this.db.client.projectRequest.findMany({
      where: { projectId },
      orderBy: [{ round: 'asc' }, { distanceKm: 'asc' }],
    });
    return rows.map(toRequest);
  }

  async listForProvider(providerId: string, statuses: RequestStatus[], limit: number) {
    const rows = await this.db.client.projectRequest.findMany({
      where: { providerId, status: { in: statuses } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toRequest);
  }

  async respond(
    requestId: string,
    status: 'accepted' | 'declined',
    at: Date,
    reason?: { reason: DeclineReason; note: string | null },
  ): Promise<ProjectRequest> {
    const row = await this.db.client.projectRequest.update({
      where: { id: requestId },
      data: {
        status,
        respondedAt: at,
        declineReason: reason?.reason ?? null,
        declineNote: reason?.note ?? null,
      },
    });
    return toRequest(row);
  }

  async markViewed(requestId: string, at: Date): Promise<void> {
    await this.db.client.projectRequest.updateMany({
      where: { id: requestId, viewedAt: null },
      data: { viewedAt: at },
    });
  }

  async withdrawPending(projectId: string, except: string[]): Promise<number> {
    const { count } = await this.db.client.projectRequest.updateMany({
      where: { projectId, status: 'pending', ...(except.length ? { id: { notIn: except } } : {}) },
      data: { status: 'withdrawn' },
    });
    return count;
  }

  async countByStatus(projectIds: string[]) {
    const rows = await this.db.client.projectRequest.groupBy({
      by: ['projectId', 'status'],
      _count: { _all: true },
      where: { projectId: { in: projectIds } },
    });
    const counts = new Map<string, Record<RequestStatus, number>>();
    for (const row of rows) {
      const entry = counts.get(row.projectId) ?? { pending: 0, accepted: 0, declined: 0, withdrawn: 0 };
      entry[row.status] = row._count._all;
      counts.set(row.projectId, entry);
    }
    return counts;
  }
}
