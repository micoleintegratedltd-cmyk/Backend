import type { Vendor, VendorContact } from './vendor.js';

export type VendorChanges = Partial<Omit<Vendor, 'ownerId' | 'createdAt' | 'contact'>> & {
  contact?: Partial<VendorContact>;
};

export interface VendorRepository {
  find(ownerId: string): Promise<Vendor | null>;
  // Creates an empty store the first time the vendor opens it.
  ensure(ownerId: string): Promise<Vendor>;
  lock(ownerId: string): Promise<void>;
  // Stores customers can see: live and verified.
  listPublic(): Promise<Vendor[]>;
  update(ownerId: string, changes: VendorChanges): Promise<Vendor>;
}
