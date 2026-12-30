import type { BlindIndex, FieldCipher } from '../../../shared/crypto/index.js';
import { fieldContext } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Prisma, StaffMember as StaffRow } from '../../../generated/prisma/client.js';
import type { NewStaff, StaffChanges, StaffRepository } from '../domain/repositories.js';
import { WEEKDAYS, type StaffMember, type StaffStatus, type Weekday } from '../domain/staff.js';

const EMAIL = 'agencies.staff.email';
const isWeekday = (value: string): value is Weekday => (WEEKDAYS as readonly string[]).includes(value);

// Staff emails are encrypted. A keyed hash of the lower-cased email finds an invite without decrypting.
export class PrismaStaffRepository implements StaffRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
    private readonly index: BlindIndex,
  ) {}

  async create(staff: NewStaff): Promise<StaffMember> {
    const id = newId();
    const { email, ...rest } = staff;
    const row = await this.db.client.staffMember.create({
      data: {
        ...rest,
        id,
        emailCipher: this.cipher.encrypt(email, fieldContext(EMAIL, id)),
        emailHash: this.hash(email),
      },
    });
    return this.toStaff(row);
  }

  async find(agencyId: string, staffId: string): Promise<StaffMember | null> {
    const row = await this.db.client.staffMember.findFirst({ where: { id: staffId, agencyId } });
    return row ? this.toStaff(row) : null;
  }

  async lock(staffId: string): Promise<StaffMember | null> {
    await this.db.client.$queryRaw`SELECT id FROM agencies.staff WHERE id = ${staffId}::uuid FOR UPDATE`;
    const row = await this.db.client.staffMember.findUnique({ where: { id: staffId } });
    return row ? this.toStaff(row) : null;
  }

  async findByUser(userId: string): Promise<StaffMember | null> {
    const row = await this.db.client.staffMember.findUnique({ where: { userId } });
    return row ? this.toStaff(row) : null;
  }

  async findByInvite(tokenHash: string): Promise<StaffMember | null> {
    const row = await this.db.client.staffMember.findUnique({ where: { inviteTokenHash: tokenHash } });
    return row ? this.toStaff(row) : null;
  }

  async findByEmail(agencyId: string, email: string): Promise<StaffMember | null> {
    const row = await this.db.client.staffMember.findUnique({
      where: { agencyId_emailHash: { agencyId, emailHash: this.hash(email) } },
    });
    return row ? this.toStaff(row) : null;
  }

  async list(
    agencyId: string,
    filter: { statuses?: StaffStatus[]; roleId?: string; skill?: string; day?: Weekday },
  ): Promise<StaffMember[]> {
    const where: Prisma.StaffMemberWhereInput = {
      agencyId,
      status: filter.statuses ? { in: filter.statuses } : undefined,
      roleId: filter.roleId,
      skills: filter.skill ? { has: filter.skill } : undefined,
      workingDays: filter.day ? { has: filter.day } : undefined,
    };
    const rows = await this.db.client.staffMember.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => this.toStaff(row));
  }

  count(agencyId: string, statuses: StaffStatus[]): Promise<number> {
    return this.db.client.staffMember.count({ where: { agencyId, status: { in: statuses } } });
  }

  countOnRole(roleId: string): Promise<number> {
    return this.db.client.staffMember.count({ where: { roleId, status: { not: 'removed' } } });
  }

  async update(staffId: string, changes: StaffChanges): Promise<StaffMember> {
    const row = await this.db.client.staffMember.update({ where: { id: staffId }, data: changes });
    return this.toStaff(row);
  }

  private hash(email: string): string {
    return this.index.compute(EMAIL, email.trim().toLowerCase()).toString('hex');
  }

  private toStaff(row: StaffRow): StaffMember {
    return {
      id: row.id,
      agencyId: row.agencyId,
      userId: row.userId,
      fullName: row.fullName,
      email: this.cipher.decrypt(row.emailCipher, fieldContext(EMAIL, row.id)),
      roleId: row.roleId,
      skills: row.skills,
      workingDays: row.workingDays.filter(isWeekday),
      status: row.status,
      inviteExpiresAt: row.inviteExpiresAt,
      idDocumentKey: row.idDocumentKey,
      acceptedAt: row.acceptedAt,
      activatedAt: row.activatedAt,
      statusReason: row.statusReason,
      statusNote: row.statusNote,
      createdAt: row.createdAt,
    };
  }
}
