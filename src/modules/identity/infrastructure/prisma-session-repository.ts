import type { StoredBytes as Bytes } from '../../../shared/crypto/index.js';
import type { Database, Prisma } from '../../../shared/database/index.js';
import type { NewSession, SessionRecord, SessionRepository, SignIn } from '../domain/repositories.js';
import type { Role } from '../domain/roles.js';

const select = {
  id: true,
  userId: true,
  familyId: true,
  activeRole: true,
  accessExpiresAt: true,
  refreshExpiresAt: true,
  rotatedAt: true,
  revokedAt: true,
  lastUsedAt: true,
  user: { select: { status: true, restrictedAt: true, adminRoles: true } },
} as const;

export class PrismaSessionRepository implements SessionRepository {
  constructor(private readonly db: Database) {}

  async create(session: NewSession): Promise<void> {
    await this.db.client.session.create({ data: session });
  }

  async findByAccessHash(hash: Bytes): Promise<SessionRecord | null> {
    const row = await this.db.client.session.findUnique({ where: { accessTokenHash: hash }, select });
    return row ? this.toRecord(row) : null;
  }

  async findByRefreshHash(hash: Bytes): Promise<SessionRecord | null> {
    const row = await this.db.client.session.findUnique({ where: { refreshTokenHash: hash }, select });
    return row ? this.toRecord(row) : null;
  }

  async markRotated(id: string, at: Date): Promise<boolean> {
    const { count } = await this.db.client.session.updateMany({
      where: { id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: at },
    });
    return count === 1;
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.db.client.session.update({ where: { id }, data: { lastUsedAt: at } });
  }

  async setActiveRole(id: string, role: Role): Promise<void> {
    await this.db.client.session.update({ where: { id }, data: { activeRole: role } });
  }

  async revoke(id: string, reason: string, at: Date): Promise<void> {
    await this.db.client.session.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: at, revokeReason: reason },
    });
  }

  async revokeFamily(familyId: string, reason: string, at: Date): Promise<void> {
    await this.db.client.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: at, revokeReason: reason },
    });
  }

  async revokeAllForUser(userId: string, reason: string, at: Date, keepFamilyId?: string): Promise<void> {
    await this.db.client.session.updateMany({
      where: { userId, revokedAt: null, ...(keepFamilyId ? { familyId: { not: keepFamilyId } } : {}) },
      data: { revokedAt: at, revokeReason: reason },
    });
  }

  async recentSignIns(userId: string, limit: number): Promise<SignIn[]> {
    const rows = await this.db.client.session.findMany({
      where: { userId },
      select: { createdAt: true, ip: true, userAgent: true, revokedAt: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      at: row.createdAt,
      ip: row.ip,
      userAgent: row.userAgent,
      revokedAt: row.revokedAt,
    }));
  }

  async sharedDevices(changedSince: Date, window: Date): Promise<{ key: string; userIds: string[] }[]> {
    // Grouping by device across accounts needs GROUP BY with a distinct count, which Prisma can't express.
    const rows = await this.db.client.$queryRaw<{ key: string; user_ids: string[] }[]>`
      SELECT encode(s.device_hash, 'hex') AS key, array_agg(DISTINCT s.user_id) AS user_ids
      FROM identity.sessions s
      JOIN identity.users u ON u.id = s.user_id
      WHERE s.device_hash IN (
          SELECT device_hash FROM identity.sessions
          WHERE device_hash IS NOT NULL AND created_at >= ${changedSince}
        )
        AND s.created_at >= ${window}
        AND cardinality(u.admin_roles) = 0
      GROUP BY s.device_hash
      HAVING count(DISTINCT s.user_id) > 1`;
    return rows.map((row) => ({ key: row.key, userIds: row.user_ids }));
  }

  private toRecord({ user, ...row }: SessionRow): SessionRecord {
    return {
      ...row,
      userStatus: user.status,
      userRestricted: user.restrictedAt !== null,
      userAdminRoles: user.adminRoles,
    };
  }
}

type SessionRow = Prisma.SessionGetPayload<{ select: typeof select }>;
