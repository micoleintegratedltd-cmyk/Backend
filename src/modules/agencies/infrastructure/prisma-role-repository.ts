import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { AgencyRole as RoleRow } from '../../../generated/prisma/client.js';
import { PERMISSIONS, ROLE_KINDS, type AgencyRole, type Permission, type RoleKind } from '../domain/roles.js';
import type { RoleRepository } from '../domain/repositories.js';

const isKind = (value: string): value is RoleKind => (ROLE_KINDS as readonly string[]).includes(value);
const isPermission = (value: string): value is Permission =>
  (PERMISSIONS as readonly string[]).includes(value);

const toRole = (row: RoleRow): AgencyRole => ({
  id: row.id,
  agencyId: row.agencyId,
  kind: isKind(row.kind) ? row.kind : 'custom',
  name: row.name,
  // Anything no longer on the permission list is ignored.
  permissions: row.permissions.filter(isPermission),
  createdAt: row.createdAt,
});

export class PrismaRoleRepository implements RoleRepository {
  constructor(private readonly db: Database) {}

  async seed(
    agencyId: string,
    roles: { kind: RoleKind; name: string; permissions: Permission[] }[],
    at: Date,
  ): Promise<void> {
    await this.db.client.agencyRole.createMany({
      data: roles.map((role) => ({ ...role, id: newId(), agencyId, createdAt: at })),
      skipDuplicates: true,
    });
  }

  async list(agencyId: string): Promise<AgencyRole[]> {
    const rows = await this.db.client.agencyRole.findMany({
      where: { agencyId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toRole);
  }

  async find(agencyId: string, roleId: string): Promise<AgencyRole | null> {
    const row = await this.db.client.agencyRole.findFirst({ where: { id: roleId, agencyId } });
    return row ? toRole(row) : null;
  }

  async create(role: {
    agencyId: string;
    kind: RoleKind;
    name: string;
    permissions: Permission[];
    createdAt: Date;
  }): Promise<AgencyRole> {
    const row = await this.db.client.agencyRole.create({ data: { ...role, id: newId() } });
    return toRole(row);
  }

  async update(roleId: string, changes: { name?: string; permissions?: Permission[] }): Promise<AgencyRole> {
    const row = await this.db.client.agencyRole.update({ where: { id: roleId }, data: changes });
    return toRole(row);
  }

  async remove(roleId: string): Promise<void> {
    await this.db.client.agencyRole.delete({ where: { id: roleId } });
  }
}
