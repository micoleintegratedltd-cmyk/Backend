import type { Database } from '../../../shared/database/index.js';
import type { Prisma } from '../../../shared/database/index.js';
import { Email } from '../domain/email.js';
import { PhoneNumber } from '../domain/phone-number.js';
import { olderThan } from '../../../shared/kernel/index.js';
import type { UserListFilter, UserRepository } from '../domain/repositories.js';
import type { Role } from '../domain/roles.js';
import { User } from '../domain/user.js';
import type { ContactCrypto } from './encrypted-contact.js';

const EMAIL = 'identity.users.email';
const PHONE = 'identity.users.phone';

type UserRow = Prisma.UserGetPayload<{ include: { roles: true } }>;

export class PrismaUserRepository implements UserRepository {
  constructor(
    private readonly db: Database,
    private readonly contact: ContactCrypto,
  ) {}

  async findById(id: string): Promise<User | null> {
    const row = await this.db.client.user.findUnique({ where: { id }, include: { roles: true } });
    return row ? this.toDomain(row) : null;
  }

  async list(filter: UserListFilter): Promise<User[]> {
    const rows = await this.db.client.user.findMany({
      where: {
        status: filter.status ?? { not: 'deleted' },
        ...(filter.role ? { roles: { some: { role: filter.role } } } : {}),
        ...(filter.restricted ? { restrictedAt: { not: null } } : {}),
        ...(filter.adminRole ? { adminRoles: { has: filter.adminRole } } : {}),
        ...olderThan(filter.before),
      },
      include: { roles: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async suspensionsEnded(now: Date): Promise<User[]> {
    const rows = await this.db.client.user.findMany({
      where: { status: 'suspended', suspendedUntil: { lte: now } },
      include: { roles: true },
      take: 100,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async countByRole(): Promise<Map<Role, number>> {
    const rows = await this.db.client.userRole.groupBy({
      by: ['role'],
      _count: { _all: true },
      where: { user: { status: 'active' } },
    });
    return new Map(rows.map((row) => [row.role, row._count._all]));
  }

  async findByEmail(email: Email): Promise<User | null> {
    const row = await this.db.client.user.findUnique({
      where: { emailIndex: this.contact.emailIndex(email) },
      include: { roles: true },
    });
    return row ? this.toDomain(row) : null;
  }

  async findOtherVerifiedByPhone(phone: PhoneNumber, excludeUserId: string): Promise<boolean> {
    const count = await this.db.client.user.count({
      where: {
        phoneIndex: this.contact.phoneIndex(phone),
        phoneVerifiedAt: { not: null },
        id: { not: excludeUserId },
      },
    });
    return count > 0;
  }

  async create(user: User): Promise<void> {
    await this.db.client.user.create({
      data: {
        id: user.id,
        ...this.columns(user),
        emailIndex: this.contact.emailIndex(user.email),
        createdAt: user.createdAt,
        roles: { create: user.roles.map((role) => ({ role })) },
      },
    });
  }

  async save(user: User): Promise<void> {
    await this.db.client.user.update({ where: { id: user.id }, data: this.columns(user) });
  }

  async addRole(userId: string, role: Role): Promise<void> {
    await this.db.client.userRole.createMany({ data: [{ userId, role }], skipDuplicates: true });
  }

  async removeRole(userId: string, role: Role): Promise<void> {
    await this.db.client.userRole.deleteMany({ where: { userId, role } });
  }

  async delete(userId: string): Promise<void> {
    await this.db.client.user.delete({ where: { id: userId } });
  }

  private columns(user: User) {
    return {
      fullName: user.fullName,
      emailCipher: this.contact.encrypt(EMAIL, user.id, user.email.value),
      emailVerifiedAt: user.emailVerifiedAt,
      phoneCipher: user.phone ? this.contact.encrypt(PHONE, user.id, user.phone.value) : null,
      phoneIndex: user.phone ? this.contact.phoneIndex(user.phone) : null,
      phoneVerifiedAt: user.phoneVerifiedAt,
      passwordHash: user.passwordHash,
      passwordChangedAt: user.passwordChangedAt,
      status: user.status,
      failedLoginCount: user.failedLoginCount,
      lockedUntil: user.lockedUntil,
      marketingOptIn: user.marketingOptIn,
      suspendedUntil: user.suspendedUntil,
      restrictedAt: user.restrictedAt,
      restrictionReason: user.restrictionReason,
      adminRoles: [...user.adminRoles],
    };
  }

  private toDomain(row: UserRow): User {
    return User.restore({
      id: row.id,
      fullName: row.fullName,
      email: Email.parse(this.contact.decrypt(EMAIL, row.id, row.emailCipher)),
      phone: row.phoneCipher ? PhoneNumber.parse(this.contact.decrypt(PHONE, row.id, row.phoneCipher)) : null,
      emailVerifiedAt: row.emailVerifiedAt,
      phoneVerifiedAt: row.phoneVerifiedAt,
      passwordHash: row.passwordHash,
      passwordChangedAt: row.passwordChangedAt,
      status: row.status,
      roles: row.roles.map((r) => r.role),
      failedLoginCount: row.failedLoginCount,
      lockedUntil: row.lockedUntil,
      marketingOptIn: row.marketingOptIn,
      suspendedUntil: row.suspendedUntil,
      restrictedAt: row.restrictedAt,
      restrictionReason: row.restrictionReason,
      adminRoles: row.adminRoles,
      createdAt: row.createdAt,
    });
  }
}
