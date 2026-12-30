import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import {
  ASKED_VIA,
  CASE_STATUSES,
  DECISION_ACTIONS,
  DISPUTE_OUTCOMES,
  DISPUTE_REASONS,
  MAX_CASE_FILES,
  PROVIDER_DISPUTE_REASONS,
  REPORT_ACTIONS,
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

// Warnings and suspensions go to the provider unless they name the agency staff member set on the report.
const target = z.enum(['provider', 'staff_member']).default('provider');

export const decideSchema = z
  .object({
    outcome: z.enum([...DISPUTE_OUTCOMES, ...REPORT_OUTCOMES]),
    providerKobo: z.number().int().min(0).optional(),
    note: text(5, 2000),
    // Extra-money reports only: what AskMico did about it.
    action: z.enum(DECISION_ACTIONS).optional(),
    target,
  })
  .refine((value) => value.outcome !== 'split' || value.providerKobo !== undefined, {
    message: "Give the artisan's share for a split.",
    path: ['providerKobo'],
  });

export const ownerSchema = z.object({ ownerId: z.uuid().nullable() });

export const staffMemberSchema = z.object({ staffMemberId: z.uuid().nullable() });

export const evidenceRequestSchema = z.object({
  from: z.enum(['customer', 'provider']),
  note: text(5, 1000),
  days: z.number().int().min(1).max(14).optional(),
});

// The note is for admins; the message, if any, is sent to the provider from AskMico.
export const contactSchema = z.object({
  note: text(3, 2000),
  message: text(5, 1000)
    .nullish()
    .transform((v) => v ?? null),
});

// The reason is sent to the person with a warning or suspension. Suspensions last 7 days unless days is given.
export const actionSchema = z.object({
  action: z.enum(REPORT_ACTIONS),
  reason: text(5, 1000),
  target,
  days: z.number().int().min(1).max(90).optional(),
});

export const adminFilter = z.object({
  kind: z.enum(['dispute', 'extra_money']).optional(),
  status: z.enum(CASE_STATUSES).optional(),
  // me, none (nobody owns it yet), or an admin's id.
  owner: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
