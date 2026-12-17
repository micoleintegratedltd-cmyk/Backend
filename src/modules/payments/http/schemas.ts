import { z } from 'zod';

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
