import type { Vendor, VendorContact } from './vendor.js';

export type VendorChanges = Partial<
  Omit<Vendor, 'ownerId' | 'createdAt' | 'contact' | 'ratingSum' | 'ratingCount'>
> & {
  contact?: Partial<VendorContact>;
};

export interface VendorRepository {
  find(ownerId: string): Promise<Vendor | null>;
  // Creates an empty store the first time the vendor opens it.
  ensure(ownerId: string): Promise<Vendor>;
  lock(ownerId: string): Promise<void>;
  // Stores customers can see: live and verified.
  listPublic(): Promise<Vendor[]>;
  addRating(ownerId: string, rating: number): Promise<void>;
  removeRating(ownerId: string, rating: number): Promise<void>;
  update(ownerId: string, changes: VendorChanges): Promise<Vendor>;
}
