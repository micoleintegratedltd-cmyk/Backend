import type { Clock, GeoPoint } from '../../../shared/kernel/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { BusinessesApi, PublicOffering } from '../../businesses/index.js';
import type { ListingPlan, ProviderType, WorkingDay } from '../domain/listing.js';

// One provider as the artisans or businesses module describes them, ready to copy into search.
export interface SourceListing {
  providerType: ProviderType;
  fullName: string;
  photoKey: string | null;
  bio: string | null;
  yearsOfExperience: number | null;
  categoryId: string | null;
  serviceIds: string[];
  // Names to show and search on top of the catalog's service names, like an artisan's own specialties.
  extraServiceNames: string[];
  startingPrice: number | null;
  workingHours: WorkingDay[];
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  serviceAreas: string[];
  travelRadiusKm: number | null;
  travelStateWide: boolean;
  verified: boolean;
  verifiedAt: Date | null;
  idVerified: boolean;
  plan: ListingPlan;
  memberSince: Date;
}

// Where providers come from: artisans and businesses. A provider id belongs to one of them only, because an
// account holds one provider type.
export class ListingSources {
  constructor(
    private readonly artisans: ArtisansApi,
    private readonly businesses: BusinessesApi,
    private readonly clock: Clock,
  ) {}

  async listing(providerId: string): Promise<SourceListing | null> {
    const [artisan, business] = await Promise.all([
      this.artisans.getListing(providerId),
      this.businesses.getListing(providerId),
    ]);
    if (artisan) {
      const { userId: _id, customServices, ...rest } = artisan;
      return { ...rest, providerType: 'individual_artisan', extraServiceNames: customServices, plan: 'free' };
    }
    if (!business) return null;
    return {
      providerType: business.type === 'agency' ? 'agency' : 'sole_business',
      fullName: business.name,
      photoKey: business.logoKey,
      bio: business.description,
      yearsOfExperience:
        business.foundedYear === null
          ? null
          : Math.max(0, this.clock.now().getUTCFullYear() - business.foundedYear),
      categoryId: business.categoryId,
      serviceIds: business.serviceIds,
      extraServiceNames: business.serviceTitles,
      startingPrice: business.startingPrice,
      workingHours: business.workingHours,
      baseState: business.baseState,
      baseArea: business.baseArea,
      basePoint: business.basePoint,
      serviceAreas: business.serviceAreas,
      travelRadiusKm: business.travelRadiusKm,
      travelStateWide: business.travelStateWide,
      verified: business.verifiedAt !== null,
      verifiedAt: business.verifiedAt,
      // The owner's identity is checked as part of the business's verification case.
      idVerified: business.verifiedAt !== null,
      plan: business.plan,
      memberSince: business.memberSince,
    };
  }

  async listableIds(): Promise<string[]> {
    const [artisans, businesses] = await Promise.all([
      this.artisans.listableIds(),
      this.businesses.listableIds(),
    ]);
    return [...new Set([...artisans, ...businesses])];
  }

  portfolio(providerId: string, type: ProviderType) {
    return type === 'individual_artisan'
      ? this.artisans.portfolio(providerId)
      : this.businesses.portfolio(providerId);
  }

  // The priced services on a business page. Artisans list specialties instead, so they have none.
  offerings(providerId: string, type: ProviderType): Promise<PublicOffering[]> {
    return type === 'individual_artisan' ? Promise.resolve([]) : this.businesses.offerings(providerId);
  }
}
