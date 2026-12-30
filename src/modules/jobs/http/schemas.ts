import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import { JOB_STATUSES, MATERIALS_PLANS } from '../domain/job.js';
import { CHARGE_KINDS, QUOTE_REJECT_REASONS } from '../domain/quote.js';
import { CHANGE_DECLINE_REASONS, HELD_OUTCOMES } from '../domain/work.js';

export const idParam = z.object({ id: z.uuid() });
export const quoteParam = z.object({ id: z.uuid(), quoteId: z.uuid() });
export const visitParam = z.object({ id: z.uuid(), visitId: z.uuid() });
export const taskParam = z.object({ id: z.uuid(), taskId: z.uuid() });
export const changeParam = z.object({ id: z.uuid(), changeId: z.uuid() });

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => v || null);
const photoKeys = z.array(z.string().min(10).max(300)).max(10);
// Up to ₦50m a line, in kobo.
const amount = z.number().int().min(0).max(5_000_000_000);

export const listFilter = z.object({
  status: z.enum(['active', 'completed', 'cancelled', 'all']).default('active'),
  projectId: z.uuid().optional(),
});

// The quotes list groups quotes the way the provider thinks of them.
export const quoteListFilter = z.object({
  status: z.enum(['open', 'accepted', 'closed', 'all']).default('all'),
});

export const adminSearch = z.object({
  status: z.enum(JOB_STATUSES).optional(),
  // A booking reference like JB-7F3A91C2, or just its last eight characters.
  reference: z
    .string()
    .trim()
    .regex(/^(JB-)?[0-9a-f]{8}$/i)
    .transform((v) => v.slice(-8).toLowerCase())
    .optional(),
  // Only escalated bookings, or only the rest.
  escalated: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const bookingNoteSchema = z.object({ body: text(3, 2000) });

export const escalateSchema = z.object({ reason: text(3, 500) });

// Only admins see the reason.
export const pauseSchema = z.object({ reason: text(3, 500) });

// The reason is shown to the customer and the provider.
export const adminCancelSchema = z.object({
  reason: text(10, 500),
  keepFare: z.boolean().default(false),
});

export const changeQueueQuery = z.object({
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const openJobSchema = z.object({ requestId: z.uuid() });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

const charges = z
  .array(z.object({ kind: z.enum(CHARGE_KINDS), label: text(2, 80), amountKobo: amount }))
  .min(1)
  .max(20);

const materials = z
  .array(
    z.object({ name: text(2, 120), quantity: z.number().positive().max(100_000), unit: optionalText(30) }),
  )
  .max(50)
  .default([]);

export const quoteSchema = z.object({
  charges,
  materials,
  validUntil: z.iso.date(),
  durationDays: z.number().int().min(1).max(365).nullable().optional(),
  warrantyMonths: z.number().int().min(0).max(120).nullable().optional(),
  approach: optionalText(2000),
  note: optionalText(1000),
});

export const quoteChangesSchema = z.object({
  lines: z.array(text(2, 80)).max(20).default([]),
  note: text(3, 1000),
});

export const quoteRejectSchema = z
  .object({ reason: z.enum(QUOTE_REJECT_REASONS), note: optionalText(500) })
  .refine((value) => value.reason !== 'other' || Boolean(value.note), {
    message: 'Write your reason.',
    path: ['note'],
  });

export const visitSchema = z
  .object({ startsAt: z.coerce.date(), endsAt: z.coerce.date(), note: optionalText(500) })
  .refine((value) => value.endsAt > value.startsAt, {
    message: 'The visit must end after it starts.',
    path: ['endsAt'],
  })
  .refine((value) => value.endsAt.getTime() - value.startsAt.getTime() <= 12 * 60 * 60 * 1000, {
    message: 'Keep the visit window under 12 hours.',
    path: ['endsAt'],
  });

export const materialsPlanSchema = z.object({ plan: z.enum(MATERIALS_PLANS) });

export const startPlanSchema = z.object({ startsAt: z.coerce.date() });

export const noteSchema = z.object({ note: optionalText(500) });

export const earlyPayoutSchema = z.object({
  amountKobo: z.number().int().min(100_000).max(5_000_000_000),
  reason: text(10, 500),
});
export const reasonSchema = z.object({ reason: optionalText(500) });

export const visitReportSchema = z.object({
  findings: text(5, 3000),
  extraMaterials: optionalText(1000),
  photos: photoKeys.default([]),
});

export const tasksSchema = z.object({
  tasks: z
    .array(
      z.object({
        title: text(2, 160),
        estimateMinutes: z.number().int().min(1).max(10_000).nullable().optional(),
      }),
    )
    .min(1)
    .max(30)
    .transform((tasks) =>
      tasks.map((task) => ({ title: task.title, estimateMinutes: task.estimateMinutes ?? null })),
    ),
});

export const tickSchema = z.object({
  done: z.boolean(),
  note: optionalText(500),
  photo: z
    .string()
    .min(10)
    .max(300)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
});

export const followUpSchema = z.object({ note: text(10, 2000), photos: photoKeys.default([]) });

export const updateSchema = z.object({ note: text(3, 2000), photos: photoKeys.default([]) });

export const completeSchema = z.object({
  note: optionalText(1000),
  photos: photoKeys.min(1, 'Add a photo of the finished work.'),
});

export const askChangeSchema = z.object({ description: text(5, 2000) });

export const changePriceSchema = z.object({ charges, materials, note: optionalText(1000) });

export const proposeChangeSchema = changePriceSchema.extend({
  description: text(5, 2000),
  photos: photoKeys.min(1, 'Add a photo that shows why the change is needed.'),
});

export const declineChangeSchema = z
  .object({ reason: z.enum(CHANGE_DECLINE_REASONS), note: optionalText(500) })
  .refine((value) => value.reason !== 'other' || Boolean(value.note), {
    message: 'Write your reason.',
    path: ['note'],
  });

export const reviewChangeSchema = z.object({ approve: z.boolean(), note: optionalText(500) });

// For a split, providerKobo is the artisan's visit fee; the customer gets the rest of the held money back.
export const settleHeldSchema = z
  .object({ outcome: z.enum(HELD_OUTCOMES), providerKobo: z.number().int().min(0).optional() })
  .refine((value) => value.outcome !== 'split' || value.providerKobo !== undefined, {
    message: "Give the artisan's visit fee for a split.",
    path: ['providerKobo'],
  });
