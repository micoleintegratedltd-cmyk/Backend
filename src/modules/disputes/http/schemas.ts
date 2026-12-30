import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import {
  ASKED_VIA,
  DISPUTE_OUTCOMES,
  DISPUTE_REASONS,
  MAX_CASE_FILES,
  PROVIDER_DISPUTE_REASONS,
  REPORT_OUTCOMES,
} from '../domain/case.js';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const files = z.array(z.string().min(10).max(300)).max(MAX_CASE_FILES).default([]);

export const idParam = z.object({ id: z.uuid() });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

// Customers and providers each have their own list of reasons; the service checks the caller used theirs.
export const disputeSchema = z.object({
  jobId: z.uuid(),
  reason: z.enum([...DISPUTE_REASONS, ...PROVIDER_DISPUTE_REASONS]),
  description: text(20, 3000),
  files,
});

export const reportSchema = z.object({
  jobId: z.uuid(),
  askedBy: text(2, 120),
  amountKobo: z.number().int().min(100).max(5_000_000_000),
  askedVia: z.enum(ASKED_VIA),
  details: text(10, 3000),
  files,
});

export const withdrawSchema = z.object({
  note: text(3, 1000)
    .nullish()
    .transform((v) => v ?? null),
});
export const respondSchema = z.object({ response: text(10, 3000), files });
export const updateSchema = z.object({ note: text(3, 2000), files });
export const noteSchema = z.object({ note: text(3, 2000) });

export const decideSchema = z
  .object({
    outcome: z.enum([...DISPUTE_OUTCOMES, ...REPORT_OUTCOMES]),
    providerKobo: z.number().int().min(0).optional(),
    note: text(5, 2000),
  })
  .refine((value) => value.outcome !== 'split' || value.providerKobo !== undefined, {
    message: "Give the artisan's share for a split.",
    path: ['providerKobo'],
  });

export const adminFilter = z.object({
  kind: z.enum(['dispute', 'extra_money']).optional(),
  status: z
    .enum(['awaiting_provider', 'awaiting_customer', 'under_review', 'resolved', 'withdrawn'])
    .optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
