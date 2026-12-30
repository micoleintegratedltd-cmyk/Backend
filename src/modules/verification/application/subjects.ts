import type { GeoPoint } from '../../../shared/kernel/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import {
  REQUIRED_BUSINESS_DOCUMENTS,
  type Decision,
  type DocumentKind,
  type SubjectType,
  type VerificationCase,
} from '../domain/case.js';

// Who or what a case is about, as the officer and admin see it. The address is only for them.
export interface SubjectDetails {
  name: string | null;
  ownerName: string | null;
  category: string | null;
  services: string[];
  address: string | null;
  state: string | null;
  area: string | null;
  point: GeoPoint | null;
  // Set on the provider's category by admin: a licence must be sent, or a field visit is advised.
  licenceRequired: boolean;
  fieldCheckRequired: boolean;
  // Documents the artisan uploaded with their application. Businesses upload theirs to the case itself.
  filedDocuments: { id: string; kind: string; fileName: string | null; url: string }[];
}

// Connects cases to the artisans and businesses they are about: their details, and what a decision changes.
export class Subjects {
  constructor(
    private readonly deps: {
      artisans: ArtisansApi;
      businesses: BusinessesApi;
      catalog: CatalogApi;
      identity: IdentityApi;
      vendors: VendorsApi;
    },
  ) {}

  async describe(verification: VerificationCase): Promise<SubjectDetails> {
    const { artisans, businesses, catalog, identity } = this.deps;
    const owner = await identity.getUser(verification.subjectId);
    if (verification.subjectType === 'artisan') {
      const [artisan, documents] = await Promise.all([
        artisans.verificationSubject(verification.subjectId),
        artisans.documents(verification.subjectId),
      ]);
      const [category, services] = await Promise.all([
        artisan?.categoryId ? catalog.getCategory(artisan.categoryId) : null,
        catalog.getServices(artisan?.serviceIds ?? []),
      ]);
      return {
        name: owner?.fullName ?? null,
        ownerName: owner?.fullName ?? null,
        category: category?.name ?? null,
        services: [...services.map((service) => service.name), ...(artisan?.customServices ?? [])],
        address: artisan?.address ?? null,
        state: artisan?.baseState ?? null,
        area: artisan?.baseArea ?? null,
        point: artisan?.basePoint ?? null,
        licenceRequired: category?.licenceRequired ?? false,
        fieldCheckRequired: category?.fieldCheckRequired ?? false,
        filedDocuments: documents,
      };
    }
    if (verification.subjectType === 'vendor') {
      const store = await this.deps.vendors.verificationSubject(verification.subjectId);
      return {
        name: store?.name ?? null,
        ownerName: owner?.fullName ?? null,
        category: null,
        services: [],
        address: store?.address ?? null,
        state: store?.baseState ?? null,
        area: store?.baseArea ?? null,
        point: store?.basePoint ?? null,
        licenceRequired: false,
        fieldCheckRequired: false,
        filedDocuments: [],
      };
    }
    const business = await businesses.verificationSubject(verification.subjectId);
    const category = business?.categoryId ? await catalog.getCategory(business.categoryId) : null;
    return {
      name: business?.name ?? null,
      ownerName: owner?.fullName ?? null,
      category: category?.name ?? null,
      services: business?.serviceTitles ?? [],
      address: business?.address ?? null,
      state: business?.baseState ?? null,
      area: business?.baseArea ?? null,
      point: business?.basePoint ?? null,
      licenceRequired: category?.licenceRequired ?? false,
      fieldCheckRequired: category?.fieldCheckRequired ?? false,
      filedDocuments: [],
    };
  }

  // The documents a business or vendor must send. A business in a licensed category also sends its licence.
  async requiredDocuments(type: SubjectType, ownerId: string): Promise<DocumentKind[]> {
    // Artisans send their documents with their application, not to the case.
    if (type === 'artisan') return [];
    if (type === 'vendor') return [...REQUIRED_BUSINESS_DOCUMENTS];
    const business = await this.deps.businesses.verificationSubject(ownerId);
    const category = business?.categoryId ? await this.deps.catalog.getCategory(business.categoryId) : null;
    return category?.licenceRequired
      ? [...REQUIRED_BUSINESS_DOCUMENTS, 'licence']
      : [...REQUIRED_BUSINESS_DOCUMENTS];
  }

  // Whether the business page or vendor store is live, which it must be before applying.
  async isLive(type: SubjectType, ownerId: string): Promise<boolean> {
    if (type === 'vendor') return (await this.deps.vendors.verificationSubject(ownerId))?.live ?? false;
    return (await this.deps.businesses.verificationSubject(ownerId))?.live ?? false;
  }

  // Carries admin's decision over to the artisan or business. An artisan asked to correct something gets a
  // rejected application they can edit and send again, as before cases existed.
  async apply(
    verification: VerificationCase,
    adminId: string,
    decision: Decision,
    reason: string | null,
    at: Date,
  ): Promise<void> {
    // Something serious was found: the account is suspended as well as not verified.
    if (decision === 'suspended') await this.deps.identity.setSuspended(verification.subjectId, true);
    if (verification.subjectType === 'artisan') {
      await this.deps.artisans.decide(
        adminId,
        verification.subjectId,
        decision === 'approved' ? 'approved' : 'rejected',
        reason,
      );
      return;
    }
    await this.verified(verification, decision === 'approved' ? at : null);
  }

  // Takes the verified badge away when a correction window closes. Artisans already hold a rejected
  // application by then, so nothing changes for them.
  async lapse(verification: VerificationCase): Promise<void> {
    if (verification.subjectType !== 'artisan') await this.verified(verification, null);
  }

  private verified(verification: VerificationCase, at: Date | null): Promise<void> {
    return verification.subjectType === 'vendor'
      ? this.deps.vendors.setVerified(verification.subjectId, at)
      : this.deps.businesses.setVerified(verification.subjectId, at);
  }
}
