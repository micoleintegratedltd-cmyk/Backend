// A priced service on a business page. It is called an offering in the code so it doesn't get mixed up with
// the application services, and a "service" everywhere the user can see.

export type OfferingStatus = 'draft' | 'live' | 'returned' | 'rejected';

export const PRICE_UNITS = [
  'per_job',
  'per_visit',
  'per_hour',
  'per_day',
  'per_home',
  'per_room',
  'per_apartment',
  'per_square_metre',
] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const MIN_OFFERING_PHOTOS = 3;
export const MAX_OFFERING_PHOTOS = 10;
export const MAX_OFFERINGS = 30;

export interface OfferingPhoto {
  id: string;
  key: string;
  sortOrder: number;
}

export interface Offering {
  id: string;
  ownerId: string;
  categoryId: string;
  serviceId: string;
  title: string;
  description: string | null;
  included: string[];
  // In naira, like the starting price on an artisan's profile.
  startingPrice: number | null;
  priceUnit: PriceUnit | null;
  duration: string | null;
  serviceAreas: string[];
  status: OfferingStatus;
  reviewNote: string | null;
  reviewedAt: Date | null;
  publishedAt: Date | null;
  photos: OfferingPhoto[];
  createdAt: Date;
  updatedAt: Date;
}

// What still has to be filled in before the service can go live.
export function missingForPublish(offering: Offering): string[] {
  const missing: string[] = [];
  if ((offering.description?.length ?? 0) < 20) missing.push('description');
  if (offering.startingPrice === null) missing.push('startingPrice');
  if (offering.priceUnit === null) missing.push('priceUnit');
  if (offering.photos.length < MIN_OFFERING_PHOTOS) missing.push('photos');
  return missing;
}

// Rejected services stay rejected; admin has to be asked again through support.
export const canPublish = (offering: Offering): boolean => offering.status !== 'rejected';
