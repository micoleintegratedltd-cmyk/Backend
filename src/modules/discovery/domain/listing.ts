import type { GeoPoint } from '../../../shared/kernel/index.js';

// A business's premium plan. Artisans are always on free. Paying businesses come first in search, Plus first of all.
export type ListingPlan = 'free' | 'premium' | 'plus';

export const PROVIDER_TYPES = ['individual_artisan', 'sole_business', 'agency'] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

export const AVAILABILITY = ['any', 'today', 'this_weekend', 'next_7_days', 'emergency'] as const;
export type Availability = (typeof AVAILABILITY)[number];

export const DEFAULT_RESULT_COUNT = 4;
export const MAX_COMPARE = 3;

export interface WorkingDay {
  day: string;
  opens: string;
  closes: string;
}

// An artisan as stored in the search copy.
export interface ProviderListing {
  providerId: string;
  fullName: string;
  photoKey: string | null;
  providerType: ProviderType;
  categoryId: string | null;
  categorySlug: string | null;
  categoryName: string | null;
  serviceIds: string[];
  serviceNames: string[];
  bio: string | null;
  yearsOfExperience: number | null;
  startingPrice: number | null;
  workingHours: WorkingDay[];
  baseState: string | null;
  baseArea: string | null;
  serviceAreas: string[];
  location: GeoPoint | null;
  travelRadiusKm: number | null;
  travelStateWide: boolean;
  verified: boolean;
  verifiedAt: Date | null;
  idVerified: boolean;
  plan: ListingPlan;
  rating: number;
  reviewCount: number;
  completedJobs: number;
  memberSince: Date;
}

export interface SearchCriteria {
  text: string | null;
  categoryId: string | null;
  serviceId: string | null;
  point: GeoPoint | null;
  state: string | null;
  providerTypes: ProviderType[];
  verifiedOnly: boolean;
  minRating: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  availability: Availability;
  maxDistanceKm: number | null;
  // Artisans to leave out, like the ones a project was already sent to.
  excludeIds: string[];
  limit: number;
  now: Date;
}

export interface SearchHit {
  listing: ProviderListing;
  distanceKm: number | null;
}

// Lower-case text that fuzzy search matches against: name, trade, specialties and areas.
export const searchDocument = (parts: (string | null | undefined)[]): string =>
  parts
    .filter((part): part is string => Boolean(part))
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

// The weekday and HH:MM time in Lagos. Lagos is UTC+1 all year, with no daylight saving.
// The Lagos calendar date, like 2026-12-18, for counting things per day.
export const lagosDate = (now: Date): string =>
  new Date(now.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);

export function lagosClock(now: Date): { day: string; time: string } {
  const local = new Date(now.getTime() + LAGOS_OFFSET_MS);
  return {
    day: DAYS[local.getUTCDay()]!,
    time: `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`,
  };
}

// Works out when the artisan is next available from their weekly hours. `openNow` is true if they are working
// at `now`.
export function nextAvailable(hours: WorkingDay[], now: Date): { at: Date; openNow: boolean } | null {
  if (hours.length === 0) return null;
  const local = new Date(now.getTime() + LAGOS_OFFSET_MS);
  const { time } = lagosClock(now);
  for (let offset = 0; offset < 8; offset += 1) {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + offset));
    const slot = hours.find((h) => h.day === DAYS[day.getUTCDay()]);
    if (!slot) continue;
    if (offset === 0 && time >= slot.closes) continue;
    if (offset === 0 && time >= slot.opens) return { at: now, openNow: true };
    const [hh, mm] = slot.opens.split(':').map(Number) as [number, number];
    return { at: new Date(day.getTime() + (hh * 60 + mm) * 60_000 - LAGOS_OFFSET_MS), openNow: false };
  }
  return null;
}
