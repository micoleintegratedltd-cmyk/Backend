import type { Role } from '../../../shared/kernel/index.js';
import type { Kobo } from '../../../shared/kernel/index.js';

export const FEE_PAYEES = ['artisan', 'sole_business', 'agency', 'vendor'] as const;
export type FeePayee = (typeof FEE_PAYEES)[number];

// The highest fee admin can set: 50%.
export const MAX_FEE_BASIS_POINTS = 5000;

export interface FeeRate {
  payee: FeePayee;
  basisPoints: number;
  updatedBy: string | null;
  updatedAt: Date | null;
}

// The fee on an amount, rounded down to the kobo so the payee never gets less than their share.
export const feeOn = (amount: Kobo, basisPoints: number): Kobo => Math.floor((amount * basisPoints) / 10_000);

// Which fee a provider pays, from the provider role on their account.
export const payeeForRoles = (roles: readonly Role[]): FeePayee => {
  if (roles.includes('agency')) return 'agency';
  if (roles.includes('sme')) return 'sole_business';
  if (roles.includes('vendor')) return 'vendor';
  return 'artisan';
};
