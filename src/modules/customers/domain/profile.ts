export const LANGUAGES = ['english', 'pidgin', 'yoruba', 'igbo', 'hausa', 'french'] as const;
export const GENDERS = ['female', 'male', 'other', 'prefer_not_to_say'] as const;
export const PROVIDER_TYPES = ['individual_artisan', 'sole_business', 'agency'] as const;
export const BUDGET_BANDS = [
  'under_20k',
  'from_20k_to_50k',
  'from_50k_to_150k',
  'from_150k_to_500k',
  'above_500k',
] as const;

export type Language = (typeof LANGUAGES)[number];
export type Gender = (typeof GENDERS)[number];
export type ProviderType = (typeof PROVIDER_TYPES)[number];
export type BudgetBand = (typeof BUDGET_BANDS)[number];

export const MIN_CUSTOMER_AGE = 18;

export interface CustomerProfile {
  userId: string;
  dateOfBirth: string | null;
  gender: Gender | null;
  preferredLanguage: Language | null;
  otherLanguages: Language[];
  photoKey: string | null;
  preferredCategoryIds: string[];
  providerTypes: ProviderType[];
  budgetBand: BudgetBand | null;
  profileSavedAt: Date | null;
  preferencesSavedAt: Date | null;
  onboardingCompletedAt: Date | null;
}

/** Whole years between an ISO date of birth (YYYY-MM-DD) and `now`, in UTC. */
export function ageOn(dateOfBirth: string, now: Date): number {
  const [year, month, day] = dateOfBirth.split('-').map(Number) as [number, number, number];
  let age = now.getUTCFullYear() - year;
  const beforeBirthday =
    now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}
