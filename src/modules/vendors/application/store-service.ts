import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import {
  approximate,
  isInNigeria,
  type Clock,
  type GeoPoint,
  type Kobo,
} from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import { outsideNigeria, storeIncomplete, storeSuspended } from '../domain/errors.js';
import type { VendorChanges, VendorRepository } from '../domain/repositories.js';
import { missingForPublish, type PickupHours, type Vendor, type VendorContact } from '../domain/vendor.js';

export const STORE_IMAGE_UPLOAD: UploadKind = {
  prefix: 'vendors/store',
  maxBytes: 5 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'image/webp'],
};

export interface StoreInput {
  name?: string;
  description?: string | null;
  categories?: string[];
  contact?: Partial<VendorContact>;
  baseState?: string | null;
  baseArea?: string | null;
  basePoint?: GeoPoint | null;
  pickupHours?: PickupHours[];
  offersPickup?: boolean;
  vatRegistered?: boolean;
  deliveryAreas?: string[];
  sameDayFeeKobo?: Kobo | null;
  standardFeeKobo?: Kobo | null;
}

export interface StoreServiceDeps {
  db: Database;
  catalog: Pick<CatalogApi, 'checkShopCategories' | 'shopCategoryNames'>;
  vendors: VendorRepository;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
}

// The vendor's store: details, contact, location, delivery, logo and cover, and putting it live.
export class StoreService {
  constructor(private readonly deps: StoreServiceDeps) {}

  // The vendor's store, created empty the first time they open it.
  get(ownerId: string): Promise<Vendor> {
    return this.deps.vendors.ensure(ownerId);
  }

  // The store's shop categories with their current names.
  async categories(vendor: Vendor): Promise<{ slug: string; name: string }[]> {
    const names = await this.deps.catalog.shopCategoryNames();
    return vendor.categories.map((slug) => ({ slug, name: names.get(slug) ?? slug }));
  }

  // Saves whichever fields were sent. A live store can't lose what it needs to stay live, and a verified
  // store that changes its name or address is checked again.
  async update(ownerId: string, input: StoreInput): Promise<Vendor> {
    const { db, vendors, events, catalog } = this.deps;
    await this.get(ownerId);
    if (input.categories) await catalog.checkShopCategories(input.categories, 'categories');
    const result = await db.transaction(async () => {
      await vendors.lock(ownerId);
      const current = (await vendors.find(ownerId))!;
      if (current.status === 'suspended') throw storeSuspended();
      const changes: VendorChanges = { ...input };
      if (input.categories) changes.categories = [...new Set(input.categories)];
      if (input.deliveryAreas)
        changes.deliveryAreas = [...new Set(input.deliveryAreas.map((area) => area.trim()))];
      if (input.basePoint) {
        if (!isInNigeria(input.basePoint)) throw outsideNigeria();
        changes.basePoint = approximate(input.basePoint);
      }
      const identityChanged =
        (input.name !== undefined && input.name !== current.name) ||
        (input.contact?.address !== undefined && input.contact.address !== current.contact.address);
      if (current.verifiedAt && identityChanged) changes.verifiedAt = null;
      const updated = await vendors.update(ownerId, changes);
      if (updated.status === 'live') {
        const missing = missingForPublish(updated);
        if (missing.length > 0) throw storeIncomplete(missing);
      }
      return { updated, reverify: current.verifiedAt !== null && updated.verifiedAt === null };
    });
    if (result.reverify) await events.publish('vendors.reverification_needed', { ownerId });
    await this.changed(ownerId);
    return result.updated;
  }

  // Puts the store live. Customers see it once AskMico has also verified it.
  async publish(ownerId: string): Promise<Vendor> {
    const { db, vendors, clock } = this.deps;
    await this.get(ownerId);
    const vendor = await db.transaction(async () => {
      await vendors.lock(ownerId);
      const current = (await vendors.find(ownerId))!;
      if (current.status === 'suspended') throw storeSuspended();
      const missing = missingForPublish(current);
      if (missing.length > 0) throw storeIncomplete(missing);
      if (current.status === 'live') return current;
      return vendors.update(ownerId, { status: 'live', publishedAt: clock.now() });
    });
    await this.changed(ownerId);
    return vendor;
  }

  // Admin approved the vendor's verification case, or it lost approval.
  async setVerified(ownerId: string, verifiedAt: Date | null): Promise<void> {
    await this.get(ownerId);
    await this.deps.vendors.update(ownerId, { verifiedAt });
    await this.changed(ownerId);
  }

  beginImageUpload(ownerId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(STORE_IMAGE_UPLOAD, ownerId, file);
  }

  // Sets the logo or the cover photo, replacing the old one.
  async setImage(ownerId: string, which: 'logo' | 'cover', key: string): Promise<Vendor> {
    const { vendors, uploads } = this.deps;
    const current = await this.get(ownerId);
    const upload = await uploads.confirm(STORE_IMAGE_UPLOAD, ownerId, key);
    const updated = await vendors.update(
      ownerId,
      which === 'logo' ? { logoKey: upload.key } : { coverKey: upload.key },
    );
    await uploads.discard(which === 'logo' ? current.logoKey : current.coverKey);
    await this.changed(ownerId);
    return updated;
  }

  fileUrl(key: string | null): Promise<string | null> {
    return key ? this.deps.uploads.downloadUrl(key) : Promise.resolve(null);
  }

  private changed(ownerId: string): Promise<void> {
    return this.deps.events.publish('vendors.store_changed', { ownerId });
  }
}
