import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';
import { CASE_STATUSES, DECISIONS, DOCUMENT_KINDS, ID_TYPES } from '../domain/case.js';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

export const idParam = z.object({ id: z.uuid() });
export const documentParams = z.object({ id: z.uuid(), documentId: z.uuid() });
export const evidenceParams = z.object({ id: z.uuid(), evidenceId: z.uuid() });
export const userIdParam = z.object({ userId: z.uuid() });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const documentSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  key: z.string().min(10).max(300),
  fileName: optionalText(120),
});

export const detailsSchema = z.object({
  idType: z.enum(ID_TYPES),
  idNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{6,20}$/, 'Enter the ID number as it is printed, letters and numbers only.'),
  // RC for companies, BN for business names, IT for trustees, followed by the digits.
  cacNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(RC|BN|IT)\s?\d{4,8}$/, 'Enter the CAC number like RC 1234567 or BN 1234567.')
    .transform((value) => value.replace(/\s/g, ''))
    .nullable()
    .default(null),
  address: text(10, 300),
});

export const visitReplySchema = z.object({ note: text(3, 500) });

export const caseListQuery = z.object({
  status: z.enum(CASE_STATUSES).optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const documentReviewSchema = z
  .object({ status: z.enum(['accepted', 'replace']), note: optionalText(500) })
  .refine((value) => value.status === 'accepted' || value.note, {
    path: ['note'],
    message: 'Say what is wrong so the provider can fix it.',
  });

export const fieldCheckSchema = z.object({ needed: z.boolean() });

export const assignSchema = z.object({ officerId: z.uuid(), instructions: optionalText(1000) });

export const noteSchema = z.object({ body: text(3, 2000) });
export const optionalNoteSchema = z.object({ body: optionalText(2000) });

// What admin still needs from the officer, and how many days they have (3 unless admin says otherwise).
export const reworkSchema = z.object({
  body: text(3, 2000),
  days: z.number().int().min(1).max(14).optional(),
});

export const decisionSchema = z.object({ decision: z.enum(DECISIONS), reason: optionalText(1000) });

const point = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

const officerFields = {
  areas: z.array(text(2, 60)).max(30),
  baseState: z.enum(NIGERIAN_STATES).nullable(),
  basePoint: point.nullable(),
  capacity: z.number().int().min(1).max(50),
};

export const newOfficerSchema = z.object({
  email: z.email().max(200),
  ...z.object(officerFields).partial().shape,
});

export const officerUpdateSchema = z
  .object({ ...officerFields, active: z.boolean() })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const officerListQuery = z.object({
  group: z.enum(['assigned', 'in_progress', 'submitted', 'history', 'all']).default('all'),
});

export const concernSchema = z.object({
  kind: z.enum(['safety', 'not_needed', 'unclear', 'no_show', 'wrong_place', 'unsafe']),
  body: text(3, 2000),
});

export const visitPlanSchema = z
  .object({ startsAt: z.coerce.date(), endsAt: z.coerce.date(), message: optionalText(500) })
  .refine((value) => value.endsAt > value.startsAt, { path: ['endsAt'], message: 'Must be after the start.' })
  .refine((value) => value.endsAt.getTime() - value.startsAt.getTime() <= 8 * 60 * 60 * 1000, {
    path: ['endsAt'],
    message: 'Keep the window to 8 hours or less.',
  });

export const arrivalSchema = z.object({ correctPlace: z.boolean(), providerPresent: z.boolean() });

export const findingsSchema = z
  .object({
    checks: z
      .array(
        z.object({
          item: text(2, 120),
          result: z.enum(['match', 'different', 'missing', 'seen', 'not_seen']),
          note: optionalText(500),
        }),
      )
      .max(30),
    notes: z.string().trim().max(4000).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const evidenceSchema = z.object({ key: z.string().min(10).max(300), label: optionalText(80) });

export const submitSchema = z.object({
  finding: z.enum(['passed', 'failed', 'needs_action']),
  // A one-line summary, like "Business address didn't match". Optional for older apps.
  title: optionalText(80),
  confirm: z.literal(true, { error: 'Confirm that these findings were recorded on site.' }),
});
