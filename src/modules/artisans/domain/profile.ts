import type { GeoPoint } from '../../../shared/kernel/index.js';

export const ARTISAN_STATUSES = ['draft', 'submitted', 'approved', 'rejected', 'suspended'] as const;
export type ArtisanStatus = (typeof ARTISAN_STATUSES)[number];

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const TRAVEL_RADII_KM = [5, 10, 20] as const;
export const MAX_PORTFOLIO_PHOTOS = 24;

export interface WorkingDay {
  day: Weekday;
  opens: string;
  closes: string;
}

export interface ArtisanProfile {
  userId: string;
  bio: string | null;
  photoKey: string | null;
  yearsOfExperience: number | null;
  categoryId: string | null;
  serviceIds: string[];
  customServices: string[];
  startingPrice: number | null;
  workingHours: WorkingDay[];
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  serviceAreas: string[];
  travelRadiusKm: number | null;
  travelStateWide: boolean;
  status: ArtisanStatus;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  verifiedAt: Date | null;
  rejectionReason: string | null;
  createdAt: Date;
}

export interface PortfolioPhoto {
  id: string;
  key: string;
  caption: string | null;
  sortOrder: number;
  createdAt: Date;
}

/** Sorts working days Monday first and keeps one entry per day. */
export function normaliseWorkingHours(days: WorkingDay[]): WorkingDay[] {
  const byDay = new Map(days.map((day) => [day.day, day]));
  return WEEKDAYS.flatMap((day) => (byDay.has(day) ? [byDay.get(day)!] : []));
}

const COMPLETENESS_CHECKS: ReadonlyArray<(profile: ArtisanProfile) => boolean> = [
  (p) => p.photoKey !== null,
  (p) => (p.bio?.length ?? 0) >= 30,
  (p) => p.yearsOfExperience !== null,
  (p) => p.categoryId !== null,
  (p) => p.serviceIds.length + p.customServices.length > 0,
  (p) => p.startingPrice !== null,
  (p) => p.workingHours.length > 0,
  (p) => p.baseArea !== null && p.basePoint !== null,
  (p) => p.travelRadiusKm !== null || p.travelStateWide,
];

/** Share of profile fields filled in, shown as the "finish your profile" percentage (H1). */
export function profileCompleteness(profile: ArtisanProfile): number {
  const done = COMPLETENESS_CHECKS.filter((check) => check(profile)).length;
  return Math.round((done / COMPLETENESS_CHECKS.length) * 100);
}

/** The fields the "Basic profile and service area" step (H0, P4) needs before an application can be submitted. */
export function missingBasicProfileFields(profile: ArtisanProfile): string[] {
  const missing: string[] = [];
  if ((profile.bio?.length ?? 0) < 30) missing.push('bio');
  if (profile.yearsOfExperience === null) missing.push('yearsOfExperience');
  if (profile.categoryId === null) missing.push('categoryId');
  if (profile.serviceIds.length + profile.customServices.length === 0) missing.push('serviceIds');
  if (profile.baseArea === null || profile.basePoint === null) missing.push('baseArea');
  if (profile.travelRadiusKm === null && !profile.travelStateWide) missing.push('travelRadiusKm');
  return missing;
}

export const LISTED_STATUSES: ArtisanStatus[] = ['draft', 'submitted', 'approved'];

/** An artisan appears in search once the basic profile is complete, unless rejected or suspended. */
export const isListable = (profile: ArtisanProfile): boolean =>
  LISTED_STATUSES.includes(profile.status) && missingBasicProfileFields(profile).length === 0;
