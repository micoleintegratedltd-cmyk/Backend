import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type {
  ArtisanProfile as ProfileRow,
  PortfolioPhoto as PhotoRow,
} from '../../../generated/prisma/client.js';
import type { ArtisanProfile, PortfolioPhoto, WorkingDay } from '../domain/profile.js';
import type {
  ApplicationQueueItem,
  ArtisanProfileRepository,
  ProfileChanges,
} from '../domain/repositories.js';

const toProfile = (row: ProfileRow): ArtisanProfile => ({
  userId: row.userId,
  bio: row.bio,
  photoKey: row.photoKey,
  yearsOfExperience: row.yearsOfExperience,
  categoryId: row.categoryId,
  serviceIds: row.serviceIds,
  customServices: row.customServices,
  startingPrice: row.startingPrice,
  workingHours: (row.workingHours as WorkingDay[] | null) ?? [],
  baseState: row.baseState,
  baseArea: row.baseArea,
  basePoint:
    row.baseLatitude !== null && row.baseLongitude !== null
      ? { latitude: row.baseLatitude, longitude: row.baseLongitude }
      : null,
  serviceAreas: row.serviceAreas,
  travelRadiusKm: row.travelRadiusKm,
  travelStateWide: row.travelStateWide,
  status: row.status,
  submittedAt: row.submittedAt,
  reviewedAt: row.reviewedAt,
  verifiedAt: row.verifiedAt,
  rejectionReason: row.rejectionReason,
  createdAt: row.createdAt,
});

const toPhoto = (row: PhotoRow): PortfolioPhoto => ({
  id: row.id,
  key: row.key,
  caption: row.caption,
  sortOrder: row.sortOrder,
  createdAt: row.createdAt,
});

export class PrismaArtisanProfileRepository implements ArtisanProfileRepository {
  constructor(private readonly db: Database) {}

  async ensure(userId: string): Promise<ArtisanProfile> {
    await this.db.client.artisanProfile.createMany({ data: [{ userId }], skipDuplicates: true });
    return toProfile(await this.db.client.artisanProfile.findUniqueOrThrow({ where: { userId } }));
  }

  async find(userId: string): Promise<ArtisanProfile | null> {
    const row = await this.db.client.artisanProfile.findUnique({ where: { userId } });
    return row ? toProfile(row) : null;
  }

  async update(userId: string, changes: ProfileChanges): Promise<ArtisanProfile> {
    const { basePoint, workingHours, ...plain } = changes;
    await this.ensure(userId);
    const row = await this.db.client.artisanProfile.update({
      where: { userId },
      data: {
        ...plain,
        ...(workingHours !== undefined ? { workingHours: workingHours.map((day) => ({ ...day })) } : {}),
        ...(basePoint !== undefined
          ? { baseLatitude: basePoint?.latitude ?? null, baseLongitude: basePoint?.longitude ?? null }
          : {}),
      },
    });
    return toProfile(row);
  }

  async lock(userId: string): Promise<void> {
    // Prisma has no SELECT ... FOR UPDATE, so the row lock is taken with a parameterised raw query.
    await this.db.client
      .$executeRaw`SELECT 1 FROM artisans.profiles WHERE user_id = ${userId}::uuid FOR UPDATE`;
  }

  async listPortfolio(userId: string): Promise<PortfolioPhoto[]> {
    const rows = await this.db.client.portfolioPhoto.findMany({
      where: { userId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toPhoto);
  }

  async addPortfolioPhoto(
    userId: string,
    photo: { key: string; caption: string | null },
  ): Promise<PortfolioPhoto> {
    const last = await this.db.client.portfolioPhoto.aggregate({
      where: { userId },
      _max: { sortOrder: true },
    });
    const row = await this.db.client.portfolioPhoto.create({
      data: { id: newId(), userId, ...photo, sortOrder: (last._max.sortOrder ?? -1) + 1 },
    });
    return toPhoto(row);
  }

  async removePortfolioPhoto(userId: string, photoId: string): Promise<PortfolioPhoto | null> {
    const row = await this.db.client.portfolioPhoto.findFirst({ where: { id: photoId, userId } });
    if (!row) return null;
    await this.db.client.portfolioPhoto.delete({ where: { id: row.id } });
    return toPhoto(row);
  }

  async listByStatus(status: ArtisanProfile['status'], limit: number): Promise<ApplicationQueueItem[]> {
    return this.db.client.artisanProfile.findMany({
      where: { status },
      select: { userId: true, status: true, categoryId: true, submittedAt: true },
      orderBy: [{ submittedAt: 'asc' }, { userId: 'asc' }],
      take: limit,
    });
  }

  async listIdsWithStatus(statuses: ArtisanProfile['status'][]): Promise<string[]> {
    const rows = await this.db.client.artisanProfile.findMany({
      where: { status: { in: statuses } },
      select: { userId: true },
    });
    return rows.map((row) => row.userId);
  }
}
