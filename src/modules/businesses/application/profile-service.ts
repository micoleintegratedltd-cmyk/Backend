import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import {
  approximate,
  isInNigeria,
  NotFoundError,
  type Clock,
  type GeoPoint,
} from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  MAX_PORTFOLIO_PHOTOS,
  missingDetails,
  missingLocations,
  normaliseWorkingHours,
  type Business,
  type BusinessContact,
  type PortfolioPhoto,
  type WorkingDay,
  type BusinessPlan,
} from '../domain/business.js';
import { businessSuspended, outsideNigeria, pageIncomplete, portfolioFull } from '../domain/errors.js';
import { missingForPublish } from '../domain/offering.js';
import type { BusinessChanges, BusinessRepository, OfferingRepository } from '../domain/repositories.js';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const LOGO_UPLOAD: UploadKind = {
  prefix: 'businesses/logos',
  maxBytes: 5 * 1024 * 1024,
  contentTypes: IMAGE_TYPES,
};

export const BUSINESS_PORTFOLIO_UPLOAD: UploadKind = {
  prefix: 'businesses/portfolio',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: IMAGE_TYPES,
};

export interface BusinessInput {
  name?: string;
  description?: string | null;
  categoryId?: string | null;
  foundedYear?: number | null;
  contact?: Partial<BusinessContact>;
  baseState?: string | null;
  baseArea?: string | null;
  basePoint?: GeoPoint | null;
  serviceAreas?: string[];
  travelRadiusKm?: number | null;
  travelStateWide?: boolean;
  workingHours?: WorkingDay[];
}

export interface ProfileServiceDeps {
  db: Database;
  businesses: BusinessRepository;
  offerings: OfferingRepository;
  identity: IdentityApi;
  catalog: CatalogApi;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
}

// The business page: details, contact, locations, logo, portfolio, and publishing it.
export class BusinessProfileService {
  constructor(private readonly deps: ProfileServiceDeps) {}

  // The owner's business, created the first time they open it. Agencies get an agency business and
  // everyone else with a business role gets a sole business.
  async get(ownerId: string): Promise<Business> {
    const existing = await this.deps.businesses.find(ownerId);
    if (existing) return existing;
    const user = await this.deps.identity.getUser(ownerId);
    if (!user) throw new NotFoundError('Account');
    return this.deps.businesses.ensure(ownerId, user.roles.includes('agency') ? 'agency' : 'sole');
  }

  // Saves whichever fields were sent. A live page can't lose a field it needs to stay live.
  async update(ownerId: string, input: BusinessInput): Promise<Business> {
    await this.get(ownerId);
    const business = await this.deps.db.transaction(async () => {
      await this.deps.businesses.lock(ownerId);
      const current = (await this.deps.businesses.find(ownerId))!;
      if (current.status === 'suspended') throw businessSuspended();
      const changes: BusinessChanges = { ...input };

      if (input.categoryId) await this.deps.catalog.resolveCategories([input.categoryId]);
      if (input.serviceAreas) changes.serviceAreas = unique(input.serviceAreas);
      if (input.workingHours) changes.workingHours = normaliseWorkingHours(input.workingHours);
      if (input.basePoint) {
        if (!isInNigeria(input.basePoint)) throw outsideNigeria();
        changes.basePoint = approximate(input.basePoint);
      }
      if (input.travelStateWide === true) changes.travelRadiusKm = null;
      if (input.travelRadiusKm != null) changes.travelStateWide = false;

      const identityChanged =
        (input.name !== undefined && input.name !== current.name) ||
        (input.contact?.address !== undefined && input.contact.address !== current.contact.address);
      if (current.verifiedAt && identityChanged) changes.verifiedAt = null;

      const updated = await this.deps.businesses.update(ownerId, changes);
      if (updated.status === 'live') {
        const missing = [...missingDetails(updated), ...missingLocations(updated)];
        if (missing.length > 0) throw pageIncomplete(missing);
      }
      return { updated, reverify: current.verifiedAt !== null && updated.verifiedAt === null };
    });
    if (business.reverify) {
      await this.deps.events.publish('businesses.reverification_needed', { ownerId });
    }
    await this.listingChanged(ownerId);
    return business.updated;
  }

  // Admin approved the business's verification case, or it lost approval.
  async setVerified(ownerId: string, verifiedAt: Date | null): Promise<void> {
    await this.get(ownerId);
    await this.deps.businesses.update(ownerId, { verifiedAt });
    await this.listingChanged(ownerId);
  }

  // The business's premium plan changed: paid, lapsed or cancelled.
  async setPlan(ownerId: string, plan: BusinessPlan): Promise<void> {
    const current = await this.get(ownerId);
    if (current.plan === plan) return;
    await this.deps.businesses.update(ownerId, { plan });
    await this.listingChanged(ownerId);
  }

  // Puts the page live. Every finished draft service goes live with it.
  async publish(ownerId: string): Promise<Business> {
    await this.get(ownerId);
    const business = await this.deps.db.transaction(async () => {
      await this.deps.businesses.lock(ownerId);
      const current = (await this.deps.businesses.find(ownerId))!;
      if (current.status === 'suspended') throw businessSuspended();
      const offerings = await this.deps.offerings.list(ownerId, ['draft', 'live']);
      const ready = offerings.filter((o) => o.status === 'draft' && missingForPublish(o).length === 0);
      const missing = [...missingDetails(current), ...missingLocations(current)];
      if (ready.length === 0 && !offerings.some((o) => o.status === 'live')) missing.push('services');
      if (missing.length > 0) throw pageIncomplete(missing);

      const now = this.deps.clock.now();
      for (const offering of ready) {
        await this.deps.offerings.update(offering.id, { status: 'live', publishedAt: now, reviewNote: null });
      }
      return this.deps.businesses.update(ownerId, {
        status: 'live',
        publishedAt: current.publishedAt ?? now,
      });
    });
    await this.listingChanged(ownerId);
    return business;
  }

  beginLogoUpload(ownerId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(LOGO_UPLOAD, ownerId, file);
  }

  async attachLogo(ownerId: string, key: string): Promise<Business> {
    const upload = await this.deps.uploads.confirm(LOGO_UPLOAD, ownerId, key);
    const previous = (await this.get(ownerId)).logoKey;
    const business = await this.deps.businesses.update(ownerId, { logoKey: upload.key });
    if (previous && previous !== upload.key) await this.deps.uploads.discard(previous);
    await this.listingChanged(ownerId);
    return business;
  }

  async removeLogo(ownerId: string): Promise<void> {
    const previous = (await this.get(ownerId)).logoKey;
    await this.deps.businesses.update(ownerId, { logoKey: null });
    await this.deps.uploads.discard(previous);
    await this.listingChanged(ownerId);
  }

  fileUrl(key: string | null): Promise<string | null> {
    return key ? this.deps.uploads.downloadUrl(key) : Promise.resolve(null);
  }

  listPortfolio(ownerId: string): Promise<PortfolioPhoto[]> {
    return this.deps.businesses.listPortfolio(ownerId);
  }

  beginPortfolioUpload(
    ownerId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    return this.deps.uploads.begin(BUSINESS_PORTFOLIO_UPLOAD, ownerId, file);
  }

  async addPortfolioPhoto(ownerId: string, key: string, caption: string | null): Promise<PortfolioPhoto> {
    const upload = await this.deps.uploads.confirm(BUSINESS_PORTFOLIO_UPLOAD, ownerId, key);
    await this.get(ownerId);
    const photo = await this.deps.db.transaction(async () => {
      await this.deps.businesses.lock(ownerId);
      const photos = await this.deps.businesses.listPortfolio(ownerId);
      if (photos.length >= MAX_PORTFOLIO_PHOTOS) throw portfolioFull();
      return this.deps.businesses.addPortfolioPhoto(ownerId, { key: upload.key, caption });
    });
    await this.listingChanged(ownerId);
    return photo;
  }

  async removePortfolioPhoto(ownerId: string, photoId: string): Promise<void> {
    const removed = await this.deps.businesses.removePortfolioPhoto(ownerId, photoId);
    if (!removed) throw new NotFoundError('Photo');
    await this.deps.uploads.discard(removed.key);
    await this.listingChanged(ownerId);
  }

  private listingChanged(ownerId: string): Promise<void> {
    return this.deps.events.publish('businesses.listing_changed', { ownerId });
  }
}

// Trims each entry and removes repeats regardless of case, keeping the spelling that came first.
export function unique(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!seen.has(trimmed.toLowerCase())) seen.set(trimmed.toLowerCase(), trimmed);
  }
  return [...seen.values()];
}
