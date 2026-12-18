import { z } from 'zod';
import { FEE_PAYEES, MAX_FEE_BASIS_POINTS } from '../domain/fees.js';

export const idParam = z.object({ id: z.uuid() });

export const transactionFilter = z.object({
  status: z.enum(['pending', 'succeeded', 'failed', 'cancelled', 'underpaid']).optional(),
});

export const payoutFilter = z.object({
  status: z.enum(['awaiting_bank_account', 'pending', 'processing', 'succeeded', 'failed']).optional(),
});

export const bankAccountSchema = z.object({
  bankCode: z.string().trim().min(2).max(20),
  accountNumber: z.string().regex(/^\d{10}$/, 'Enter the 10-digit account number.'),
});

export const earningsQuery = z.object({
  period: z.enum(['7d', '30d', '3m', '6m', '12m']).default('30d'),
});

export const feePayeeParam = z.object({ payee: z.enum(FEE_PAYEES) });

// A percentage with at most two decimal places, like 8 or 7.5, stored as basis points.
export const feeSchema = z.object({
  percent: z
    .number()
    .min(0)
    .max(MAX_FEE_BASIS_POINTS / 100)
    .refine((value) => Number.isInteger(Math.round(value * 1e6) / 1e4), 'Use at most two decimal places.'),
});
