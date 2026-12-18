import { z } from 'zod';
import { INTERVALS, PAID_PLANS } from '../domain/plan.js';

export const checkoutSchema = z.object({
  plan: z.enum(PAID_PLANS),
  interval: z.enum(INTERVALS),
});

export const planParam = z.object({ code: z.enum(PAID_PLANS) });

export const priceSchema = z.object({
  // Up to ₦10,000,000 a month.
  monthlyKobo: z.number().int().min(10_000).max(1_000_000_000),
  yearlyDiscountPercent: z.number().int().min(0).max(50),
});

export const ownerParam = z.object({ ownerId: z.uuid() });

export const managerSchema = z.object({ managerId: z.uuid().nullable() });

export const subscriptionListQuery = z.object({
  status: z.enum(['active', 'grace', 'ended']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
