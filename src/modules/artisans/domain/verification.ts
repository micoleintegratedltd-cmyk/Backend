import type { GeoPoint } from '../../../shared/kernel/index.js';

export const ID_DOCUMENT_TYPES = [
  'nin_slip',
  'voters_card',
  'drivers_licence',
  'international_passport',
] as const;
export type IdDocumentType = (typeof ID_DOCUMENT_TYPES)[number];

export const GENDERS = ['female', 'male', 'other', 'prefer_not_to_say'] as const;
export type Gender = (typeof GENDERS)[number];

export const MIN_ARTISAN_AGE = 18;

export interface WorkshopAddress {
  state: string;
  area: string;
  line: string;
  landmark: string | null;
  coordinates: GeoPoint | null;
}

// Personal details we check against official records. These are never shown publicly.
export interface VerificationInfo {
  firstName: string | null;
  lastName: string | null;
  dateOfBirth: string | null;
  gender: Gender | null;
  alternatePhone: string | null;
  workshop: WorkshopAddress | null;
  idType: IdDocumentType | null;
}

export const EMPTY_VERIFICATION: VerificationInfo = {
  firstName: null,
  lastName: null,
  dateOfBirth: null,
  gender: null,
  alternatePhone: null,
  workshop: null,
  idType: null,
};

export function missingVerificationFields(info: VerificationInfo): string[] {
  const missing: string[] = [];
  if (!info.firstName) missing.push('firstName');
  if (!info.lastName) missing.push('lastName');
  if (!info.dateOfBirth) missing.push('dateOfBirth');
  if (!info.workshop) missing.push('workshop');
  return missing;
}
