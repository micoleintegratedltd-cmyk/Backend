import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { fromBigInt } from '../../../shared/kernel/index.js';
import type { Vendor as VendorRow } from '../../../generated/prisma/client.js';
import type { VendorChanges, VendorRepository } from '../domain/repositories.js';
import type { PickupHours, Vendor } from '../domain/vendor.js';

const PHONE = 'vendors.vendors.phone';
const EMAIL = 'vendors.vendors.email';
const ADDRESS = 'vendors.vendors.address';

const kobo = (value: bigint | null) => (value === null ? null : fromBigInt(value));
const big = (value: number | null | undefined) =>
  value === undefined ? undefined : value === null ? null : BigInt(value);

export class PrismaVendorRepository implements VendorRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async find(ownerId: string): Promise<Vendor | null> {
    const row = await this.db.client.vendor.findUnique({ where: { ownerId } });
    return row ? this.toVendor(row) : null;
  }

  async ensure(ownerId: string): Promise<Vendor> {
    await this.db.client.vendor.createMany({ data: [{ ownerId }], skipDuplicates: true });
    return this.toVendor(await this.db.client.vendor.findUniqueOrThrow({ where: { ownerId } }));
  }

  async lock(ownerId: string): Promise<void> {
    await this.db.client
      .$queryRaw`SELECT owner_id FROM vendors.vendors WHERE owner_id = ${ownerId}::uuid FOR UPDATE`;
  }

  async addRating(ownerId: string, rating: number): Promise<void> {
    await this.db.client.vendor.update({
      where: { ownerId },
      data: { ratingSum: { increment: rating }, ratingCount: { increment: 1 } },
    });
  }

  async removeRating(ownerId: string, rating: number): Promise<void> {
    await this.db.client.vendor.update({
      where: { ownerId },
      data: { ratingSum: { decrement: rating }, ratingCount: { decrement: 1 } },
    });
  }

  async listPublic(): Promise<Vendor[]> {
    const rows = await this.db.client.vendor.findMany({
      where: { status: 'live', verifiedAt: { not: null } },
      orderBy: [{ verifiedAt: 'asc' }, { ownerId: 'asc' }],
    });
    return rows.map((row) => this.toVendor(row));
  }

  async update(ownerId: string, changes: VendorChanges): Promise<Vendor> {
    const { basePoint, contact, pickupHours, sameDayFeeKobo, standardFeeKobo, ...plain } = changes;
    const row = await this.db.client.vendor.update({
      where: { ownerId },
      data: {
        ...plain,
        sameDayFeeKobo: big(sameDayFeeKobo),
        standardFeeKobo: big(standardFeeKobo),
        ...(pickupHours !== undefined ? { pickupHours: pickupHours.map((day) => ({ ...day })) } : {}),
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
    return this.toVendor(row);
  }

  private toVendor(row: VendorRow): Vendor {
    return {
      ownerId: row.ownerId,
      name: row.name,
      description: row.description,
      categories: row.categories,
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
      pickupHours: (row.pickupHours as PickupHours[] | null) ?? [],
      offersPickup: row.offersPickup,
      vatRegistered: row.vatRegistered,
      deliveryAreas: row.deliveryAreas,
      sameDayFeeKobo: kobo(row.sameDayFeeKobo),
      standardFeeKobo: kobo(row.standardFeeKobo),
      logoKey: row.logoKey,
      ratingSum: row.ratingSum,
      ratingCount: row.ratingCount,
      coverKey: row.coverKey,
      status: row.status,
      publishedAt: row.publishedAt,
      verifiedAt: row.verifiedAt,
      createdAt: row.createdAt,
    };
  }
}
