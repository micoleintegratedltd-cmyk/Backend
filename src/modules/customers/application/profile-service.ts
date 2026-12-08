import { ageOn, type Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { tooYoung } from '../domain/errors.js';
import {
  MIN_CUSTOMER_AGE,
  type BudgetBand,
  type CustomerProfile,
  type Gender,
  type Language,
  type ProviderType,
} from '../domain/profile.js';
import type { CustomerRepository } from '../domain/repositories.js';

export const AVATAR_UPLOAD: UploadKind = {
  prefix: 'customers/avatars',
  maxBytes: 5 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png'],
};

export interface ProfileInput {
  fullName?: string;
  dateOfBirth?: string | null;
  gender?: Gender | null;
  preferredLanguage?: Language | null;
  otherLanguages?: Language[];
}

export interface PreferencesInput {
  categoryIds: string[];
  providerTypes: ProviderType[];
  budgetBand: BudgetBand | null;
}

export interface ProfileServiceDeps {
  repo: CustomerRepository;
  identity: IdentityApi;
  catalog: CatalogApi;
  uploads: Uploads;
  clock: Clock;
}

// The customer's basic profile, photo and service preferences.
export class ProfileService {
  constructor(private readonly deps: ProfileServiceDeps) {}

  get(userId: string): Promise<CustomerProfile> {
    return this.deps.repo.ensureProfile(userId);
  }

  async update(userId: string, input: ProfileInput): Promise<CustomerProfile> {
    const { fullName, ...changes } = input;
    if (changes.dateOfBirth && ageOn(changes.dateOfBirth, this.deps.clock.now()) < MIN_CUSTOMER_AGE) {
      throw tooYoung();
    }
    if (changes.otherLanguages) changes.otherLanguages = [...new Set(changes.otherLanguages)];
    if (fullName !== undefined) await this.deps.identity.renameUser(userId, fullName);
    return this.deps.repo.updateProfile(userId, { ...changes, profileSavedAt: this.deps.clock.now() });
  }

  beginPhotoUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(AVATAR_UPLOAD, userId, file);
  }

  async attachPhoto(userId: string, key: string): Promise<CustomerProfile> {
    const upload = await this.deps.uploads.confirm(AVATAR_UPLOAD, userId, key);
    const previous = (await this.deps.repo.ensureProfile(userId)).photoKey;
    const profile = await this.deps.repo.updateProfile(userId, {
      photoKey: upload.key,
      profileSavedAt: this.deps.clock.now(),
    });
    if (previous && previous !== upload.key) await this.deps.uploads.discard(previous);
    return profile;
  }

  async removePhoto(userId: string): Promise<CustomerProfile> {
    const previous = (await this.deps.repo.ensureProfile(userId)).photoKey;
    const profile = await this.deps.repo.updateProfile(userId, { photoKey: null });
    await this.deps.uploads.discard(previous);
    return profile;
  }

  photoUrl(profile: CustomerProfile): Promise<string | null> {
    return profile.photoKey ? this.deps.uploads.downloadUrl(profile.photoKey) : Promise.resolve(null);
  }

  async updatePreferences(userId: string, input: PreferencesInput): Promise<CustomerProfile> {
    const categories = await this.deps.catalog.resolveCategories(input.categoryIds);
    return this.deps.repo.updateProfile(userId, {
      preferredCategoryIds: categories.map((category) => category.id),
      providerTypes: [...new Set(input.providerTypes)],
      budgetBand: input.budgetBand,
      preferencesSavedAt: this.deps.clock.now(),
    });
  }

  // The customer's preferred categories that are still active, in the order they picked them.
  async preferredCategories(profile: CustomerProfile) {
    if (profile.preferredCategoryIds.length === 0) return [];
    const active = new Map((await this.deps.catalog.listCategories()).map((c) => [c.id, c]));
    return profile.preferredCategoryIds.flatMap((id) => {
      const category = active.get(id);
      return category ? [{ id: category.id, slug: category.slug, name: category.name }] : [];
    });
  }
}
