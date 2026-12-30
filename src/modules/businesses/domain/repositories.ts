import type { PageCursor } from '../../../shared/kernel/index.js';
import type { Business, BusinessType, PortfolioPhoto } from './business.js';
import type { Offering, OfferingPhoto, OfferingStatus } from './offering.js';

export type BusinessChanges = Partial<Omit<Business, 'ownerId' | 'type' | 'createdAt' | 'contact'>> & {
  contact?: Partial<Business['contact']>;
};

export interface BusinessRepository {
  ensure(ownerId: string, type: BusinessType): Promise<Business>;
  find(ownerId: string): Promise<Business | null>;
  update(ownerId: string, changes: BusinessChanges): Promise<Business>;
  // Locks the business row until the transaction ends, so counts checked under it stay true.
  lock(ownerId: string): Promise<void>;
  listIdsWithStatus(status: Business['status']): Promise<string[]>;
  listPortfolio(ownerId: string): Promise<PortfolioPhoto[]>;
  addPortfolioPhoto(ownerId: string, photo: { key: string; caption: string | null }): Promise<PortfolioPhoto>;
  removePortfolioPhoto(ownerId: string, photoId: string): Promise<PortfolioPhoto | null>;
}

export type OfferingChanges = Partial<
  Pick<
    Offering,
    | 'categoryId'
    | 'serviceId'
    | 'title'
    | 'description'
    | 'included'
    | 'startingPrice'
    | 'priceUnit'
    | 'duration'
    | 'serviceAreas'
    | 'status'
    | 'reviewNote'
    | 'reviewedAt'
    | 'publishedAt'
  >
>;

export type NewOffering = Pick<Offering, 'ownerId' | 'categoryId' | 'serviceId' | 'title'> & OfferingChanges;

export interface OfferingRepository {
  create(offering: NewOffering): Promise<Offering>;
  find(id: string): Promise<Offering | null>;
  list(ownerId: string, statuses?: OfferingStatus[]): Promise<Offering[]>;
  // Services from every business with these statuses, newest first, for the admin review list.
  listByStatus(statuses: OfferingStatus[], limit: number, before?: PageCursor): Promise<Offering[]>;
  count(ownerId: string): Promise<number>;
  update(id: string, changes: OfferingChanges): Promise<Offering>;
  remove(id: string): Promise<Offering | null>;
  addPhoto(offeringId: string, key: string): Promise<OfferingPhoto>;
  removePhoto(offeringId: string, photoId: string): Promise<OfferingPhoto | null>;
}
