import type { GeoPoint } from '../../../shared/kernel/index.js';
import type { Address } from './address.js';
import type { NotificationSettings } from './notifications.js';
import type { CustomerProfile } from './profile.js';

export type ProfileChanges = Partial<Omit<CustomerProfile, 'userId'>>;

export interface NewAddress {
  label: string;
  state: string;
  area: string;
  line: string;
  landmark: string | null;
  coordinates: GeoPoint | null;
}

export interface CustomerRepository {
  ensureProfile(userId: string): Promise<CustomerProfile>;
  hasProfile(userId: string): Promise<boolean>;
  updateProfile(userId: string, changes: ProfileChanges): Promise<CustomerProfile>;
  listAddresses(userId: string): Promise<Address[]>;
  findAddress(userId: string, addressId: string): Promise<Address | null>;
  findDefaultAddress(userId: string): Promise<Address | null>;
  countAddresses(userId: string): Promise<number>;
  createAddress(userId: string, address: NewAddress, isDefault: boolean): Promise<Address>;
  updateAddress(address: Address): Promise<Address>;
  deleteAddress(userId: string, addressId: string): Promise<void>;
  setDefaultAddress(userId: string, addressId: string): Promise<void>;
  getNotifications(userId: string): Promise<NotificationSettings>;
  saveNotifications(userId: string, settings: NotificationSettings): Promise<NotificationSettings>;
  // Locks the customer's profile row so address changes for the same person happen one at a time.
  lockProfile(userId: string): Promise<void>;
}
