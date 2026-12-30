import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import { FEE_PAYEES, MAX_FEE_BASIS_POINTS } from '../domain/fees.js';

export const idParam = z.object({ id: z.uuid() });

export const transactionFilter = z.object({
  status: z.enum(['pending', 'succeeded', 'failed', 'cancelled', 'underpaid']).optional(),
  // deposit and top_up are job payments; subscription and order are premium plans and shop orders.
  purpose: z.enum(['deposit', 'top_up', 'subscription', 'order']).optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const payoutFilter = z.object({
  status: z.enum(['awaiting_bank_account', 'pending', 'processing', 'succeeded', 'failed']).optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(100).default(50),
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

export const statementQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM, like 2026-11.'),
  format: z.enum(['json', 'csv']).default('json'),
});
