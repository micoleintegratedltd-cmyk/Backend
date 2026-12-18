import type { Database } from '../../../shared/database/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import { roleInUse, roleLocked } from '../domain/errors.js';
import type { ChangeLog, RoleRepository, StaffRepository } from '../domain/repositories.js';
import { allowedPermissions, type AgencyRole, type Permission } from '../domain/roles.js';
import type { AgencyAccess } from './access-service.js';

// The owner's roles screen: the standard roles and their own, with every change written to the change log.
export class RoleService {
  constructor(
    private readonly deps: {
      db: Database;
      roles: RoleRepository;
      staff: StaffRepository;
      changes: ChangeLog;
      clock: Clock;
    },
  ) {}

  async create(owner: AgencyAccess, input: { name: string; permissions: Permission[] }): Promise<AgencyRole> {
    const { db, roles, clock } = this.deps;
    return db.transaction(async () => {
      const role = await roles.create({
        agencyId: owner.agencyId,
        kind: 'custom',
        name: input.name,
        permissions: allowedPermissions('custom', input.permissions),
        createdAt: clock.now(),
      });
      await this.log(owner, role, 'role_created', { permissions: role.permissions });
      return role;
    });
  }

  // Renames a role or changes what it allows. The owner's own role can't change.
  async update(
    owner: AgencyAccess,
    roleId: string,
    input: { name?: string; permissions?: Permission[] },
  ): Promise<AgencyRole> {
    const { db, roles } = this.deps;
    const role = await this.get(owner.agencyId, roleId);
    if (role.kind === 'super_admin') throw roleLocked();
    return db.transaction(async () => {
      const updated = await roles.update(roleId, {
        name: input.name,
        permissions: input.permissions ? allowedPermissions(role.kind, input.permissions) : undefined,
      });
      await this.log(owner, updated, 'role_updated', {
        from: { name: role.name, permissions: role.permissions },
        to: { name: updated.name, permissions: updated.permissions },
      });
      return updated;
    });
  }

  // Only roles the owner made can go, and only once nobody is on them.
  async remove(owner: AgencyAccess, roleId: string): Promise<void> {
    const { db, roles, staff } = this.deps;
    const role = await this.get(owner.agencyId, roleId);
    if (role.kind !== 'custom') throw roleLocked();
    if ((await staff.countOnRole(roleId)) > 0) throw roleInUse();
    await db.transaction(async () => {
      await this.log(owner, role, 'role_deleted', { name: role.name });
      await roles.remove(roleId);
    });
  }

  async get(agencyId: string, roleId: string): Promise<AgencyRole> {
    const role = await this.deps.roles.find(agencyId, roleId);
    if (!role) throw new NotFoundError('Role');
    return role;
  }

  private log(owner: AgencyAccess, role: AgencyRole, kind: string, details: Record<string, unknown>) {
    return this.deps.changes.add({
      agencyId: owner.agencyId,
      actorId: owner.userId,
      staffId: null,
      roleId: role.id,
      kind,
      details,
      createdAt: this.deps.clock.now(),
    });
  }
}
