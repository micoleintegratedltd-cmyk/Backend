import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';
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

// For delivery, send a saved addressId (customers) or the address itself. The receiver is optional, for when
// someone else takes the delivery, like a site foreman.
export const checkoutSchema = z
  .object({
    vendorId: z.uuid(),
    fulfilment: z.enum(['pickup', 'standard', 'same_day']),
    addressId: z
      .uuid()
      .nullish()
      .transform((value) => value ?? null),
    address: z
      .object({
        line: z.string().trim().min(3).max(200),
        landmark: optional(120),
        area: z.string().trim().min(2).max(80),
        state: z.enum(NIGERIAN_STATES),
      })
      .nullish()
      .transform((value) => value ?? null),
    receiverName: optional(120),
    receiverPhone: z
      .string()
      .trim()
      .regex(/^(\+234|0)[789][01]\d{8}$/, 'Use a Nigerian mobile number.')
      .nullish()
      .transform((value) => (value ? value.replace(/^0/, '+234') : null)),
    note: optional(500),
  })
  .refine((value) => !(value.addressId && value.address), {
    message: 'Send a saved addressId or an address, not both.',
    path: ['address'],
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

export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(300) });

export const answerSchema = z.object({ agree: z.boolean() });

export const issueSchema = z.object({
  reason: z.enum(['wrong_item', 'damaged', 'missing_items', 'not_as_described', 'other']),
  note: optional(1000),
});

export const noteSchema = z.object({ note: optional(1000) });

export const partRefundSchema = z.object({ amountKobo: z.number().int().min(100), note: optional(1000) });

export const decisionSchema = z.object({
  refundKobo: z.number().int().min(0),
  note: z.string().trim().min(3).max(1000),
});

const stars = z.number().int().min(1).max(5);
export const reviewSchema = z.object({
  store: z.object({ rating: stars, comment: optional(1000) }),
  products: z
    .array(z.object({ productId: z.uuid(), rating: stars, comment: optional(1000) }))
    .max(50)
    .default([]),
});

export const issueListQuery = z.object({
  status: z.enum(['open', 'replacing', 'partly_refunded', 'escalated', 'resolved']).default('escalated'),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const vendorParam = z.object({ vendorId: z.uuid() });
