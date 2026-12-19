import type { GeoPoint, Kobo } from '../../../shared/kernel/index.js';

// What the shop sells, as customers browse it. Vendors pick the ones they sell in.
export const SHOP_CATEGORY_SLUGS = [
  'hardware-fittings',
  'timber',
  'tools',
  'paint-finishes',
  'plumbing-supplies',
  'electrical',
  'building-materials',
  'cleaning-supplies',
] as const;
export type ShopCategory = (typeof SHOP_CATEGORY_SLUGS)[number];

export const SHOP_CATEGORY_NAMES: Record<ShopCategory, string> = {
  'hardware-fittings': 'Hardware & fittings',
  timber: 'Timber',
  tools: 'Tools',
  'paint-finishes': 'Paint & finishes',
  'plumbing-supplies': 'Plumbing supplies',
  electrical: 'Electrical',
  'building-materials': 'Building materials',
  'cleaning-supplies': 'Cleaning supplies',
};

export type VendorStatus = 'draft' | 'live' | 'suspended';

export interface PickupHours {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  opens: string;
  closes: string;
}

export interface VendorContact {
  phone: string | null;
  email: string | null;
  address: string | null;
}

export interface Vendor {
  ownerId: string;
  name: string | null;
  description: string | null;
  categories: ShopCategory[];
  contact: VendorContact;
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  pickupHours: PickupHours[];
  offersPickup: boolean;
  deliveryAreas: string[];
  sameDayFeeKobo: Kobo | null;
  standardFeeKobo: Kobo | null;
  logoKey: string | null;
  coverKey: string | null;
  ratingSum: number;
  ratingCount: number;
  status: VendorStatus;
  publishedAt: Date | null;
  verifiedAt: Date | null;
  createdAt: Date;
}

export const MIN_DESCRIPTION_LENGTH = 30;

// What a store needs before it can go live: who it is, how to reach it, where it is, and a way to get goods
// to customers (pickup, or delivery areas with a fee).
export function missingForPublish(vendor: Vendor): string[] {
  const missing: string[] = [];
  if (!vendor.name) missing.push('name');
  if ((vendor.description?.length ?? 0) < MIN_DESCRIPTION_LENGTH) missing.push('description');
  if (vendor.categories.length === 0) missing.push('categories');
  if (!vendor.contact.phone) missing.push('contact.phone');
  if (!vendor.contact.address) missing.push('contact.address');
  if (!vendor.baseState) missing.push('baseState');
  if (!vendor.baseArea) missing.push('baseArea');
  if (!vendor.basePoint) missing.push('basePoint');
  const delivers = vendor.deliveryAreas.length > 0 && vendor.standardFeeKobo !== null;
  if (!vendor.offersPickup && !delivers) missing.push('delivery');
  return missing;
}

// Customers only ever see stores that are live and verified by AskMico.
export const isPublic = (vendor: Vendor) => vendor.status === 'live' && vendor.verifiedAt !== null;
