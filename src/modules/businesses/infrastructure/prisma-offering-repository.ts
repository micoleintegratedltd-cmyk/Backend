import type { Database } from '../../../shared/database/index.js';
import { newId, updatedBefore, type PageCursor } from '../../../shared/kernel/index.js';
import type {
  BusinessService as OfferingRow,
  BusinessServicePhoto as PhotoRow,
} from '../../../generated/prisma/client.js';
import type { Offering, OfferingPhoto, OfferingStatus } from '../domain/offering.js';
import type { NewOffering, OfferingChanges, OfferingRepository } from '../domain/repositories.js';

const withPhotos = { photos: { orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }] } };

const toPhoto = (row: PhotoRow): OfferingPhoto => ({ id: row.id, key: row.key, sortOrder: row.sortOrder });

const toOffering = (row: OfferingRow & { photos: PhotoRow[] }): Offering => ({
  id: row.id,
  ownerId: row.ownerId,
  categoryId: row.categoryId,
  serviceId: row.serviceId,
  title: row.title,
  description: row.description,
  included: row.included,
  startingPrice: row.startingPrice,
  priceUnit: row.priceUnit,
  duration: row.duration,
  serviceAreas: row.serviceAreas,
  status: row.status,
  reviewNote: row.reviewNote,
  reviewedAt: row.reviewedAt,
  publishedAt: row.publishedAt,
  photos: row.photos.map(toPhoto),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

// Saves and loads the services a business offers, with their photos.
export class PrismaOfferingRepository implements OfferingRepository {
  constructor(private readonly db: Database) {}

  async create(offering: NewOffering): Promise<Offering> {
    const row = await this.db.client.businessService.create({
      data: { id: newId(), ...offering },
      include: withPhotos,
    });
    return toOffering(row);
  }

  async find(id: string): Promise<Offering | null> {
    const row = await this.db.client.businessService.findUnique({ where: { id }, include: withPhotos });
    return row ? toOffering(row) : null;
  }

  async list(ownerId: string, statuses?: OfferingStatus[]): Promise<Offering[]> {
    const rows = await this.db.client.businessService.findMany({
      where: { ownerId, ...(statuses ? { status: { in: statuses } } : {}) },
      include: withPhotos,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toOffering);
  }

  async listByStatus(statuses: OfferingStatus[], limit: number, before?: PageCursor): Promise<Offering[]> {
    const rows = await this.db.client.businessService.findMany({
      where: { status: { in: statuses }, ...updatedBefore(before) },
      include: withPhotos,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toOffering);
  }

  count(ownerId: string): Promise<number> {
    return this.db.client.businessService.count({ where: { ownerId } });
  }

  async update(id: string, changes: OfferingChanges): Promise<Offering> {
    const row = await this.db.client.businessService.update({
      where: { id },
      data: changes,
      include: withPhotos,
    });
    return toOffering(row);
  }

  async remove(id: string): Promise<Offering | null> {
    const row = await this.db.client.businessService.findUnique({ where: { id }, include: withPhotos });
    if (!row) return null;
    await this.db.client.businessService.delete({ where: { id } });
    return toOffering(row);
  }

  async addPhoto(offeringId: string, key: string): Promise<OfferingPhoto> {
    const last = await this.db.client.businessServicePhoto.aggregate({
      where: { serviceId: offeringId },
      _max: { sortOrder: true },
    });
    const row = await this.db.client.businessServicePhoto.create({
      data: { id: newId(), serviceId: offeringId, key, sortOrder: (last._max.sortOrder ?? -1) + 1 },
    });
    return toPhoto(row);
  }

  async removePhoto(offeringId: string, photoId: string): Promise<OfferingPhoto | null> {
    const row = await this.db.client.businessServicePhoto.findFirst({
      where: { id: photoId, serviceId: offeringId },
    });
    if (!row) return null;
    await this.db.client.businessServicePhoto.delete({ where: { id: row.id } });
    return toPhoto(row);
  }
}
