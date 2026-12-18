import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { PermissionRequest, PermissionRequestRepository } from '../domain/repositories.js';

export class PrismaPermissionRequestRepository implements PermissionRequestRepository {
  constructor(private readonly db: Database) {}

  create(
    request: Pick<
      PermissionRequest,
      'agencyId' | 'requestedBy' | 'staffId' | 'roleId' | 'note' | 'createdAt'
    >,
  ): Promise<PermissionRequest> {
    return this.db.client.permissionRequest.create({ data: { ...request, id: newId() } });
  }

  find(agencyId: string, requestId: string): Promise<PermissionRequest | null> {
    return this.db.client.permissionRequest.findFirst({ where: { id: requestId, agencyId } });
  }

  async lock(requestId: string): Promise<PermissionRequest | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM agencies.permission_requests WHERE id = ${requestId}::uuid FOR UPDATE`;
    return this.db.client.permissionRequest.findUnique({ where: { id: requestId } });
  }

  list(agencyId: string, status?: PermissionRequest['status']): Promise<PermissionRequest[]> {
    return this.db.client.permissionRequest.findMany({
      where: { agencyId, status },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  decide(requestId: string, status: 'approved' | 'rejected', at: Date): Promise<PermissionRequest> {
    return this.db.client.permissionRequest.update({
      where: { id: requestId },
      data: { status, decidedAt: at },
    });
  }
}
