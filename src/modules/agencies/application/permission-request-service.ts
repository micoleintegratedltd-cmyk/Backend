import type { Database } from '../../../shared/database/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import { wrongStaffStatus } from '../domain/errors.js';
import type {
  ChangeLog,
  PermissionRequest,
  PermissionRequestRepository,
  StaffRepository,
} from '../domain/repositories.js';
import type { AgencyAccess } from './access-service.js';

// Admins asking to move someone to another role. Only the owner decides, and the answer is logged.
export class PermissionRequestService {
  constructor(
    private readonly deps: {
      db: Database;
      requests: PermissionRequestRepository;
      staff: StaffRepository;
      changes: ChangeLog;
      clock: Clock;
    },
  ) {}

  list(access: AgencyAccess, status?: PermissionRequest['status']) {
    return this.deps.requests.list(access.agencyId, status);
  }

  async decide(owner: AgencyAccess, requestId: string, approve: boolean): Promise<PermissionRequest> {
    const { db, requests, staff, changes, clock } = this.deps;
    if (!(await requests.find(owner.agencyId, requestId))) throw new NotFoundError('Request');
    return db.transaction(async () => {
      const request = await requests.lock(requestId);
      if (request?.status !== 'pending') throw wrongStaffStatus('take another answer to this request');
      const member = await staff.lock(request.staffId);
      if (approve && (!member || member.status === 'removed')) throw wrongStaffStatus('change role');
      if (approve) await staff.update(request.staffId, { roleId: request.roleId });
      const decided = await requests.decide(requestId, approve ? 'approved' : 'rejected', clock.now());
      await changes.add({
        agencyId: owner.agencyId,
        actorId: owner.userId,
        staffId: request.staffId,
        roleId: request.roleId,
        kind: approve ? 'role_change_approved' : 'role_change_rejected',
        details: { requestedBy: request.requestedBy, from: member?.roleId ?? null },
        createdAt: clock.now(),
      });
      return decided;
    });
  }
}
