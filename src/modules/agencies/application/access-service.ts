import type { IdentityApi } from '../../identity/index.js';
import { missingPermission, notAnAgency, ownerOnly } from '../domain/errors.js';
import type { RoleRepository, StaffRepository } from '../domain/repositories.js';
import { STANDARD_ROLES, type AgencyRole, type Permission } from '../domain/roles.js';
import type { StaffMember } from '../domain/staff.js';
import type { Clock } from '../../../shared/kernel/index.js';

// Who someone is inside an agency: the owner, with every permission, or a member of staff with their role's.
export interface AgencyAccess {
  agencyId: string;
  userId: string;
  isOwner: boolean;
  staff: StaffMember | null;
  role: AgencyRole;
  permissions: ReadonlySet<Permission>;
}

// Works out what the signed-in user may do in their agency. Staff only have permissions while active.
export class AccessService {
  constructor(
    private readonly deps: {
      identity: IdentityApi;
      roles: RoleRepository;
      staff: StaffRepository;
      clock: Clock;
    },
  ) {}

  // The agency's roles, with the standard ones added the first time.
  async roles(agencyId: string): Promise<AgencyRole[]> {
    await this.deps.roles.seed(agencyId, STANDARD_ROLES, this.deps.clock.now());
    return this.deps.roles.list(agencyId);
  }

  async resolve(userId: string): Promise<AgencyAccess> {
    const user = await this.deps.identity.getUser(userId);
    if (user?.roles.includes('agency')) {
      const owner = (await this.roles(userId)).find((role) => role.kind === 'super_admin');
      if (!owner) throw new Error(`Agency ${userId} has no Super Admin role.`);
      return {
        agencyId: userId,
        userId,
        isOwner: true,
        staff: null,
        role: owner,
        permissions: new Set(owner.permissions),
      };
    }
    const staff = await this.deps.staff.findByUser(userId);
    if (!staff || staff.status === 'removed') throw notAnAgency();
    const role = await this.deps.roles.find(staff.agencyId, staff.roleId);
    if (!role) throw notAnAgency();
    const permissions = new Set(staff.status === 'active' ? role.permissions : []);
    return { agencyId: staff.agencyId, userId, isOwner: false, staff, role, permissions };
  }

  async require(userId: string, ...anyOf: Permission[]): Promise<AgencyAccess> {
    const access = await this.resolve(userId);
    if (!anyOf.some((permission) => access.permissions.has(permission))) throw missingPermission();
    return access;
  }

  async owner(userId: string): Promise<AgencyAccess> {
    const access = await this.resolve(userId);
    if (!access.isOwner) throw ownerOnly();
    return access;
  }
}

// Nobody can hand out more than they have: a non-owner may only give or manage roles inside their own access.
export const canHandle = (access: AgencyAccess, role: AgencyRole) =>
  access.isOwner || role.permissions.every((permission) => access.permissions.has(permission));
