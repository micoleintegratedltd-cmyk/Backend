import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type {
  Business as BusinessRow,
  BusinessPortfolioPhoto as PhotoRow,
} from '../../../generated/prisma/client.js';
import type { Business, BusinessType, PortfolioPhoto, WorkingDay } from '../domain/business.js';
import type { BusinessChanges, BusinessRepository } from '../domain/repositories.js';

const PHONE = 'businesses.businesses.phone';
const EMAIL = 'businesses.businesses.email';
const ADDRESS = 'businesses.businesses.address';

const toPhoto = (row: PhotoRow): PortfolioPhoto => ({
  id: row.id,
  key: row.key,
  caption: row.caption,
  sortOrder: row.sortOrder,
  createdAt: row.createdAt,
});

// Saves and loads businesses. The phone, email and street address are encrypted and tied to their business.
export class PrismaBusinessRepository implements BusinessRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async ensure(ownerId: string, type: BusinessType): Promise<Business> {
    await this.db.client.business.createMany({ data: [{ ownerId, type }], skipDuplicates: true });
    return this.toBusiness(await this.db.client.business.findUniqueOrThrow({ where: { ownerId } }));
  }

  async find(ownerId: string): Promise<Business | null> {
    const row = await this.db.client.business.findUnique({ where: { ownerId } });
    return row ? this.toBusiness(row) : null;
  }

  async update(ownerId: string, changes: BusinessChanges): Promise<Business> {
    const { basePoint, workingHours, contact, ...plain } = changes;
    const row = await this.db.client.business.update({
      where: { ownerId },
      data: {
        ...plain,
        ...(workingHours !== undefined ? { workingHours: workingHours.map((day) => ({ ...day })) } : {}),
        ...(basePoint !== undefined
          ? { baseLatitude: basePoint?.latitude ?? null, baseLongitude: basePoint?.longitude ?? null }
          : {}),
        ...(contact?.phone !== undefined
          ? { phoneCipher: this.cipher.encryptNullable(contact.phone, fieldContext(PHONE, ownerId)) }
          : {}),
        ...(contact?.email !== undefined
          ? { emailCipher: this.cipher.encryptNullable(contact.email, fieldContext(EMAIL, ownerId)) }
          : {}),
        ...(contact?.address !== undefined
          ? { addressCipher: this.cipher.encryptNullable(contact.address, fieldContext(ADDRESS, ownerId)) }
          : {}),
      },
    });
    return this.toBusiness(row);
  }

  async lock(ownerId: string): Promise<void> {
    // Prisma can't do SELECT ... FOR UPDATE, so we lock the row with a parameterised raw query.
    await this.db.client
      .$executeRaw`SELECT 1 FROM businesses.businesses WHERE owner_id = ${ownerId}::uuid FOR UPDATE`;
  }

  async listIdsWithStatus(status: Business['status']): Promise<string[]> {
    const rows = await this.db.client.business.findMany({ where: { status }, select: { ownerId: true } });
    return rows.map((row) => row.ownerId);
  }

  async listPortfolio(ownerId: string): Promise<PortfolioPhoto[]> {
    const rows = await this.db.client.businessPortfolioPhoto.findMany({
      where: { ownerId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toPhoto);
  }

  async addPortfolioPhoto(
    ownerId: string,
    photo: { key: string; caption: string | null },
  ): Promise<PortfolioPhoto> {
    const last = await this.db.client.businessPortfolioPhoto.aggregate({
      where: { ownerId },
      _max: { sortOrder: true },
    });
    const row = await this.db.client.businessPortfolioPhoto.create({
      data: { id: newId(), ownerId, ...photo, sortOrder: (last._max.sortOrder ?? -1) + 1 },
    });
    return toPhoto(row);
  }

  async removePortfolioPhoto(ownerId: string, photoId: string): Promise<PortfolioPhoto | null> {
    const row = await this.db.client.businessPortfolioPhoto.findFirst({ where: { id: photoId, ownerId } });
    if (!row) return null;
    await this.db.client.businessPortfolioPhoto.delete({ where: { id: row.id } });
    return toPhoto(row);
  }

  private toBusiness(row: BusinessRow): Business {
    return {
      ownerId: row.ownerId,
      type: row.type,
      name: row.name,
      logoKey: row.logoKey,
      description: row.description,
      categoryId: row.categoryId,
      foundedYear: row.foundedYear,
      contact: {
        phone: this.cipher.decryptNullable(row.phoneCipher, fieldContext(PHONE, row.ownerId)),
        email: this.cipher.decryptNullable(row.emailCipher, fieldContext(EMAIL, row.ownerId)),
        address: this.cipher.decryptNullable(row.addressCipher, fieldContext(ADDRESS, row.ownerId)),
      },
      baseState: row.baseState,
      baseArea: row.baseArea,
      basePoint:
        row.baseLatitude !== null && row.baseLongitude !== null
          ? { latitude: row.baseLatitude, longitude: row.baseLongitude }
          : null,
      serviceAreas: row.serviceAreas,
      travelRadiusKm: row.travelRadiusKm,
      travelStateWide: row.travelStateWide,
      workingHours: (row.workingHours as WorkingDay[] | null) ?? [],
      status: row.status,
      publishedAt: row.publishedAt,
      verifiedAt: row.verifiedAt,
      plan: row.plan,
      createdAt: row.createdAt,
    };
  }
}
