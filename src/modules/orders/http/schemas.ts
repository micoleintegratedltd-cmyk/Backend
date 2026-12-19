import { z } from 'zod';
import { MAX_QUANTITY } from '../domain/order.js';

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

export const idParam = z.object({ id: z.uuid() });
export const productParam = z.object({ productId: z.uuid() });

export const cartLineSchema = z.object({
  productId: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
});
export const quantitySchema = z.object({ quantity: z.number().int().min(1).max(MAX_QUANTITY) });

export const checkoutSchema = z.object({
  vendorId: z.uuid(),
  fulfilment: z.enum(['pickup', 'standard', 'same_day']),
  addressId: z
    .uuid()
    .nullish()
    .transform((value) => value ?? null),
  note: optional(500),
});

const STATUSES = [
  'awaiting_payment',
  'paid',
  'accepted',
  'ready_for_pickup',
  'dispatched',
  'delivered',
  'completed',
  'rejected',
  'expired',
  'cancelled',
] as const;

export const listQuery = z.object({
  status: z.enum(STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const rejectSchema = z.object({ reason: z.string().trim().min(3).max(300) });

export const dispatchSchema = z.object({
  riderName: z.string().trim().min(2).max(80),
  riderPhone: z
    .string()
    .trim()
    .regex(/^\+?\d{7,15}$/, 'Enter a valid phone number.'),
});
