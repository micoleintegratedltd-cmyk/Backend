import type { GeoPoint } from '../../../shared/kernel/index.js';

export const BUSINESS_TYPES = ['sole', 'agency'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export type BusinessStatus = 'draft' | 'live' | 'suspended';
// The premium plan the business is on. The subscriptions module sets it.
export type BusinessPlan = 'free' | 'premium' | 'plus';

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const TRAVEL_RADII_KM = [10, 25] as const;
export const MAX_PORTFOLIO_PHOTOS = 12;
export const MIN_DESCRIPTION_LENGTH = 30;

export interface WorkingDay {
  day: Weekday;
  opens: string;
  closes: string;
}

export interface BusinessContact {
  phone: string | null;
  email: string | null;
  // The street address. Customers never see it; it is used for verification and field visits.
  address: string | null;
}

export interface Business {
  ownerId: string;
  type: BusinessType;
  name: string | null;
  logoKey: string | null;
  description: string | null;
  categoryId: string | null;
  foundedYear: number | null;
  contact: BusinessContact;
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  serviceAreas: string[];
  travelRadiusKm: number | null;
  travelStateWide: boolean;
  workingHours: WorkingDay[];
  status: BusinessStatus;
  publishedAt: Date | null;
  verifiedAt: Date | null;
  plan: BusinessPlan;
  createdAt: Date;
}

export interface PortfolioPhoto {
  id: string;
  key: string;
  caption: string | null;
  sortOrder: number;
  createdAt: Date;
}

// Puts working days in order starting from Monday and keeps one entry per day.
export function normaliseWorkingHours(days: WorkingDay[]): WorkingDay[] {
  const byDay = new Map(days.map((day) => [day.day, day]));
  return WEEKDAYS.flatMap((day) => (byDay.has(day) ? [byDay.get(day)!] : []));
}

// The "Business details" step: name, category, description and how to reach the business.
export function missingDetails(business: Business): string[] {
  const missing: string[] = [];
  if (!business.name) missing.push('name');
  if (!business.categoryId) missing.push('categoryId');
  if ((business.description?.length ?? 0) < MIN_DESCRIPTION_LENGTH) missing.push('description');
  if (!business.contact.phone) missing.push('contact.phone');
  if (!business.contact.address) missing.push('contact.address');
  return missing;
}

// The "Locations" step: where the business is based and how far it travels.
export function missingLocations(business: Business): string[] {
  const missing: string[] = [];
  if (!business.baseArea || !business.basePoint) missing.push('baseArea');
  if (business.serviceAreas.length === 0) missing.push('serviceAreas');
  if (business.travelRadiusKm === null && !business.travelStateWide) missing.push('travelRadiusKm');
  return missing;
}
