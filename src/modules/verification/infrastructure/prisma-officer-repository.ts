import type { Database } from '../../../shared/database/index.js';
import type { FieldOfficer as OfficerRow } from '../../../generated/prisma/client.js';
import type { FieldOfficer } from '../domain/officer.js';
import type { OfficerRepository } from '../domain/repositories.js';

const toOfficer = (row: OfficerRow): FieldOfficer => ({
  userId: row.userId,
  areas: row.areas,
  baseState: row.baseState,
  basePoint:
    row.baseLatitude !== null && row.baseLongitude !== null
      ? { latitude: row.baseLatitude, longitude: row.baseLongitude }
      : null,
  capacity: row.capacity,
  active: row.active,
  createdAt: row.createdAt,
});

export class PrismaOfficerRepository implements OfficerRepository {
  constructor(private readonly db: Database) {}

  async find(userId: string): Promise<FieldOfficer | null> {
    const row = await this.db.client.fieldOfficer.findUnique({ where: { userId } });
    return row ? toOfficer(row) : null;
  }

  async list(): Promise<FieldOfficer[]> {
    const rows = await this.db.client.fieldOfficer.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map(toOfficer);
  }

  async save(officer: Omit<FieldOfficer, 'createdAt'>): Promise<FieldOfficer> {
    const { basePoint, userId, ...rest } = officer;
    const data = {
      ...rest,
      baseLatitude: basePoint?.latitude ?? null,
      baseLongitude: basePoint?.longitude ?? null,
    };
    const row = await this.db.client.fieldOfficer.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return toOfficer(row);
  }
}
