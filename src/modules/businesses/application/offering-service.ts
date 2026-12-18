import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import {
  businessSuspended,
  offeringIncomplete,
  offeringPhotosFull,
  offeringRejected,
  tooManyOfferings,
} from '../domain/errors.js';
import {
  canPublish,
  MAX_OFFERING_PHOTOS,
  MAX_OFFERINGS,
  MIN_OFFERING_PHOTOS,
  missingForPublish,
  type Offering,
  type OfferingPhoto,
  type PriceUnit,
} from '../domain/offering.js';
import type { BusinessRepository, OfferingChanges, OfferingRepository } from '../domain/repositories.js';
import { unique, type BusinessProfileService } from './profile-service.js';

export const OFFERING_PHOTO_UPLOAD: UploadKind = {
  prefix: 'businesses/services',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'image/webp'],
};

export interface OfferingInput {
  categoryId?: string;
  serviceId?: string;
  title?: string;
  description?: string | null;
  included?: string[];
  startingPrice?: number | null;
  priceUnit?: PriceUnit | null;
  duration?: string | null;
  serviceAreas?: string[];
}

export interface OfferingServiceDeps {
  db: Database;
  businesses: BusinessRepository;
  offerings: OfferingRepository;
  profiles: BusinessProfileService;
  catalog: CatalogApi;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
}

// The services a business offers: adding and editing them, their photos, and putting them live.
export class OfferingService {
  constructor(private readonly deps: OfferingServiceDeps) {}

  list(ownerId: string): Promise<Offering[]> {
    return this.deps.offerings.list(ownerId);
  }

  // One of the owner's services. Another business's service is reported as not found.
  async get(ownerId: string, id: string): Promise<Offering> {
    const offering = await this.deps.offerings.find(id);
    if (!offering || offering.ownerId !== ownerId) throw new NotFoundError('Service');
    return offering;
  }

  // Saves a new service as a draft. The title defaults to the subcategory's name.
  async create(
    ownerId: string,
    input: OfferingInput & { categoryId: string; serviceId: string },
  ): Promise<Offering> {
    const business = await this.deps.profiles.get(ownerId);
    if (business.status === 'suspended') throw businessSuspended();
    const selection = await this.deps.catalog.resolveSelection(input.categoryId, [input.serviceId]);
    return this.deps.db.transaction(async () => {
      await this.deps.businesses.lock(ownerId);
      if ((await this.deps.offerings.count(ownerId)) >= MAX_OFFERINGS) throw tooManyOfferings();
      return this.deps.offerings.create({
        ...this.cleaned(input),
        ownerId,
        categoryId: selection.category.id,
        serviceId: selection.services[0]!.id,
        title: input.title ?? selection.services[0]!.name,
      });
    });
  }

  // Edits show on the business page straight away, so a live service can't lose what it needs to stay live.
  async update(ownerId: string, id: string, input: OfferingInput): Promise<Offering> {
    const current = await this.get(ownerId, id);
    if (current.status === 'rejected') throw offeringRejected();
    const changes: OfferingChanges = this.cleaned(input);
    if (input.categoryId !== undefined || input.serviceId !== undefined) {
      const selection = await this.deps.catalog.resolveSelection(input.categoryId ?? current.categoryId, [
        input.serviceId ?? current.serviceId,
      ]);
      changes.categoryId = selection.category.id;
      changes.serviceId = selection.services[0]!.id;
    }
    const offering = await this.deps.db.transaction(async () => {
      const updated = await this.deps.offerings.update(id, changes);
      if (updated.status === 'live') {
        const missing = missingForPublish(updated);
        if (missing.length > 0) throw offeringIncomplete(missing);
      }
      return updated;
    });
    if (offering.status === 'live') await this.listingChanged(ownerId);
    return offering;
  }

  // Puts the service live, including one admin returned for changes.
  async publish(ownerId: string, id: string): Promise<Offering> {
    const current = await this.get(ownerId, id);
    if (!canPublish(current)) throw offeringRejected();
    const business = await this.deps.profiles.get(ownerId);
    if (business.status === 'suspended') throw businessSuspended();
    const missing = missingForPublish(current);
    if (missing.length > 0) throw offeringIncomplete(missing);
    const offering = await this.deps.offerings.update(id, {
      status: 'live',
      publishedAt: this.deps.clock.now(),
      reviewNote: null,
    });
    await this.listingChanged(ownerId);
    return offering;
  }

  // Takes the service off the business page and keeps it as a draft.
  async unpublish(ownerId: string, id: string): Promise<Offering> {
    const current = await this.get(ownerId, id);
    if (current.status !== 'live') return current;
    const offering = await this.deps.offerings.update(id, { status: 'draft' });
    await this.listingChanged(ownerId);
    return offering;
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.get(ownerId, id);
    const removed = await this.deps.offerings.remove(id);
    for (const photo of removed?.photos ?? []) await this.deps.uploads.discard(photo.key);
    await this.listingChanged(ownerId);
  }

  async beginPhotoUpload(
    ownerId: string,
    id: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    await this.get(ownerId, id);
    return this.deps.uploads.begin(OFFERING_PHOTO_UPLOAD, ownerId, file);
  }

  async addPhoto(ownerId: string, id: string, key: string): Promise<OfferingPhoto> {
    await this.get(ownerId, id);
    const upload = await this.deps.uploads.confirm(OFFERING_PHOTO_UPLOAD, ownerId, key);
    const photo = await this.deps.db.transaction(async () => {
      await this.deps.businesses.lock(ownerId);
      const current = await this.get(ownerId, id);
      if (current.photos.length >= MAX_OFFERING_PHOTOS) throw offeringPhotosFull();
      return this.deps.offerings.addPhoto(id, upload.key);
    });
    await this.listingChanged(ownerId);
    return photo;
  }

  // A live service keeps at least the photos it needs, so the owner adds a new one before removing one.
  async removePhoto(ownerId: string, id: string, photoId: string): Promise<void> {
    const current = await this.get(ownerId, id);
    if (!current.photos.some((photo) => photo.id === photoId)) throw new NotFoundError('Photo');
    if (current.status === 'live' && current.photos.length <= MIN_OFFERING_PHOTOS) {
      throw offeringIncomplete(['photos']);
    }
    const removed = await this.deps.offerings.removePhoto(id, photoId);
    await this.deps.uploads.discard(removed?.key ?? null);
    await this.listingChanged(ownerId);
  }

  fileUrl(key: string): Promise<string | null> {
    return this.deps.uploads.downloadUrl(key);
  }

  private cleaned(input: OfferingInput): OfferingChanges {
    const { categoryId: _category, serviceId: _service, ...fields } = input;
    return {
      ...fields,
      ...(fields.included ? { included: unique(fields.included) } : {}),
      ...(fields.serviceAreas ? { serviceAreas: unique(fields.serviceAreas) } : {}),
    };
  }

  private listingChanged(ownerId: string): Promise<void> {
    return this.deps.events.publish('businesses.listing_changed', { ownerId });
  }
}
