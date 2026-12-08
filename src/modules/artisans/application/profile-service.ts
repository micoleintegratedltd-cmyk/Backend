import type { EventBus } from '../../../shared/events/index.js';
import { approximate, isInNigeria, NotFoundError, type GeoPoint } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { categoryRequired, outsideNigeria, portfolioFull } from '../domain/errors.js';
import {
  MAX_PORTFOLIO_PHOTOS,
  normaliseWorkingHours,
  type ArtisanProfile,
  type PortfolioPhoto,
  type WorkingDay,
} from '../domain/profile.js';
import type { ArtisanProfileRepository, ProfileChanges } from '../domain/repositories.js';
import type { Database } from '../../../shared/database/index.js';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const ARTISAN_PHOTO_UPLOAD: UploadKind = {
  prefix: 'artisans/photos',
  maxBytes: 5 * 1024 * 1024,
  contentTypes: IMAGE_TYPES,
};

export const PORTFOLIO_UPLOAD: UploadKind = {
  prefix: 'artisans/portfolio',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: IMAGE_TYPES,
};

export interface ProfileInput {
  fullName?: string;
  bio?: string | null;
  yearsOfExperience?: number | null;
  categoryId?: string | null;
  serviceIds?: string[];
  customServices?: string[];
  startingPrice?: number | null;
  workingHours?: WorkingDay[];
  baseState?: string | null;
  baseArea?: string | null;
  basePoint?: GeoPoint | null;
  serviceAreas?: string[];
  travelRadiusKm?: number | null;
  travelStateWide?: boolean;
}

export interface ProfileServiceDeps {
  db: Database;
  repo: ArtisanProfileRepository;
  identity: IdentityApi;
  catalog: CatalogApi;
  uploads: Uploads;
  events: EventBus;
}

// The artisan's public profile: trade, specialties, prices, working hours, service area, photo and portfolio.
export class ArtisanProfileService {
  constructor(private readonly deps: ProfileServiceDeps) {}

  get(userId: string): Promise<ArtisanProfile> {
    return this.deps.repo.ensure(userId);
  }

  // Saves whichever fields were sent. The profile form autosaves, so most calls change only a field or two.
  async update(userId: string, input: ProfileInput): Promise<ArtisanProfile> {
    const { fullName, ...fields } = input;
    const profile = await this.deps.db.transaction(async () => {
      const current = await this.deps.repo.ensure(userId);
      const changes: ProfileChanges = { ...fields };

      if (fields.categoryId !== undefined || fields.serviceIds !== undefined) {
        Object.assign(changes, await this.selection(current, fields));
      }
      if (fields.customServices) changes.customServices = unique(fields.customServices);
      if (fields.serviceAreas) changes.serviceAreas = unique(fields.serviceAreas);
      if (fields.workingHours) changes.workingHours = normaliseWorkingHours(fields.workingHours);
      if (fields.basePoint) {
        if (!isInNigeria(fields.basePoint)) throw outsideNigeria();
        changes.basePoint = approximate(fields.basePoint);
      }
      if (fields.travelStateWide === true) changes.travelRadiusKm = null;
      if (fields.travelRadiusKm != null) changes.travelStateWide = false;

      if (fullName !== undefined) await this.deps.identity.renameUser(userId, fullName);
      return this.deps.repo.update(userId, changes);
    });
    await this.listingChanged(userId);
    return profile;
  }

  beginPhotoUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(ARTISAN_PHOTO_UPLOAD, userId, file);
  }

  async attachPhoto(userId: string, key: string): Promise<ArtisanProfile> {
    const upload = await this.deps.uploads.confirm(ARTISAN_PHOTO_UPLOAD, userId, key);
    const previous = (await this.deps.repo.ensure(userId)).photoKey;
    const profile = await this.deps.repo.update(userId, { photoKey: upload.key });
    if (previous && previous !== upload.key) await this.deps.uploads.discard(previous);
    await this.listingChanged(userId);
    return profile;
  }

  async removePhoto(userId: string): Promise<ArtisanProfile> {
    const previous = (await this.deps.repo.ensure(userId)).photoKey;
    const profile = await this.deps.repo.update(userId, { photoKey: null });
    await this.deps.uploads.discard(previous);
    await this.listingChanged(userId);
    return profile;
  }

  photoUrl(profile: Pick<ArtisanProfile, 'photoKey'>): Promise<string | null> {
    return profile.photoKey ? this.deps.uploads.downloadUrl(profile.photoKey) : Promise.resolve(null);
  }

  listPortfolio(userId: string): Promise<PortfolioPhoto[]> {
    return this.deps.repo.listPortfolio(userId);
  }

  beginPortfolioUpload(
    userId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    return this.deps.uploads.begin(PORTFOLIO_UPLOAD, userId, file);
  }

  async addPortfolioPhoto(userId: string, key: string, caption: string | null): Promise<PortfolioPhoto> {
    const upload = await this.deps.uploads.confirm(PORTFOLIO_UPLOAD, userId, key);
    const photo = await this.deps.db.transaction(async () => {
      await this.deps.repo.ensure(userId);
      await this.deps.repo.lock(userId);
      if ((await this.deps.repo.listPortfolio(userId)).length >= MAX_PORTFOLIO_PHOTOS) throw portfolioFull();
      return this.deps.repo.addPortfolioPhoto(userId, { key: upload.key, caption });
    });
    await this.listingChanged(userId);
    return photo;
  }

  async removePortfolioPhoto(userId: string, photoId: string): Promise<void> {
    const removed = await this.deps.repo.removePortfolioPhoto(userId, photoId);
    if (!removed) throw new NotFoundError('Photo');
    await this.deps.uploads.discard(removed.key);
    await this.listingChanged(userId);
  }

  // Checks the trade and its specialties together. If the trade changes and no new specialties come with it,
  // the old ones are cleared.
  private async selection(current: ArtisanProfile, fields: ProfileInput): Promise<ProfileChanges> {
    const categoryId = fields.categoryId !== undefined ? fields.categoryId : current.categoryId;
    const tradeChanged = fields.categoryId !== undefined && fields.categoryId !== current.categoryId;
    const serviceIds = fields.serviceIds ?? (tradeChanged ? [] : current.serviceIds);
    if (!categoryId) {
      if (serviceIds.length > 0) throw categoryRequired();
      return { categoryId: null, serviceIds: [] };
    }
    const resolved = await this.deps.catalog.resolveSelection(categoryId, serviceIds);
    return { categoryId, serviceIds: resolved.services.map((service) => service.id) };
  }

  private listingChanged(userId: string): Promise<void> {
    return this.deps.events.publish('artisans.listing_changed', { userId });
  }
}

// Trims each entry and removes repeats regardless of case, keeping the spelling that came first.
function unique(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!seen.has(trimmed.toLowerCase())) seen.set(trimmed.toLowerCase(), trimmed);
  }
  return [...seen.values()];
}
