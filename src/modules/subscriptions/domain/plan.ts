import type { Kobo } from '../../../shared/kernel/index.js';

export const PLAN_CODES = ['free', 'premium', 'plus'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];
export type PaidPlan = Exclude<PlanCode, 'free'>;
export const PAID_PLANS: PaidPlan[] = ['premium', 'plus'];

export const INTERVALS = ['monthly', 'yearly'] as const;
export type BillingInterval = (typeof INTERVALS)[number];

// A business on Free can take this many leads in a Lagos calendar month.
export const FREE_LEADS_PER_MONTH = 10;
// A renewal invoice goes out this many days before the period ends.
export const RENEWAL_NOTICE_DAYS = 7;
// After an unpaid period ends, the plan keeps working for this many days before going back to Free.
export const GRACE_DAYS = 7;

export interface Plan {
  code: PlanCode;
  monthlyKobo: Kobo;
  yearlyDiscountPercent: number;
  updatedAt: Date | null;
}

export interface PlanFeatures {
  // Null means no limit.
  leadsPerMonth: number | null;
  priorityInSearch: boolean;
  premiumBadge: boolean;
  reports: boolean;
  featuredOnCategoryPages: boolean;
  accountManager: boolean;
  earlyPayoutRequests: boolean;
  // How many people an agency can have on its staff list.
  staffLimit: number;
}

export const PLAN_NAMES: Record<PlanCode, string> = {
  free: 'Free',
  premium: 'Business Premium',
  plus: 'Business Plus',
};

// What each plan includes, as the pricing screen lists it.
export const PLAN_FEATURES: Record<PlanCode, PlanFeatures> = {
  free: {
    leadsPerMonth: FREE_LEADS_PER_MONTH,
    priorityInSearch: false,
    premiumBadge: false,
    reports: false,
    featuredOnCategoryPages: false,
    accountManager: false,
    earlyPayoutRequests: false,
    staffLimit: 5,
  },
  premium: {
    leadsPerMonth: null,
    priorityInSearch: true,
    premiumBadge: true,
    reports: true,
    featuredOnCategoryPages: false,
    accountManager: false,
    earlyPayoutRequests: false,
    staffLimit: 20,
  },
  plus: {
    leadsPerMonth: null,
    priorityInSearch: true,
    premiumBadge: true,
    reports: true,
    featuredOnCategoryPages: true,
    accountManager: true,
    earlyPayoutRequests: true,
    staffLimit: 50,
  },
};

// The prices approved on 2026-12-18. Used when admin hasn't stored a price.
export const DEFAULT_PLANS: Record<PlanCode, Omit<Plan, 'updatedAt'>> = {
  free: { code: 'free', monthlyKobo: 0, yearlyDiscountPercent: 0 },
  premium: { code: 'premium', monthlyKobo: 1_500_000, yearlyDiscountPercent: 15 },
  plus: { code: 'plus', monthlyKobo: 3_500_000, yearlyDiscountPercent: 15 },
};

// Twelve months less the yearly discount, rounded down to the naira.
export function priceFor(
  plan: Pick<Plan, 'monthlyKobo' | 'yearlyDiscountPercent'>,
  interval: BillingInterval,
): Kobo {
  if (interval === 'monthly') return plan.monthlyKobo;
  const yearly = (plan.monthlyKobo * 12 * (100 - plan.yearlyDiscountPercent)) / 100;
  return Math.floor(yearly / 100) * 100;
}

// The same day of the month one period later. A start on the 31st ends on the last day of a shorter month.
export function addPeriod(start: Date, interval: BillingInterval): Date {
  const months = interval === 'monthly' ? 1 : 12;
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

// Credit for the unused part of a paid period, so changing plans mid-period doesn't charge twice.
export function unusedCredit(paid: Kobo, periodStart: Date, periodEnd: Date, now: Date): Kobo {
  const total = periodEnd.getTime() - periodStart.getTime();
  const left = periodEnd.getTime() - now.getTime();
  if (total <= 0 || left <= 0) return 0;
  return Math.floor((paid * Math.min(left, total)) / total);
}

// The order plans rank in: a change to a cheaper plan waits for the end of the period instead.
export const PLAN_RANK: Record<PlanCode, number> = { free: 0, premium: 1, plus: 2 };
