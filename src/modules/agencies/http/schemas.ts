import { z } from 'zod';
import { PERMISSIONS } from '../domain/roles.js';
import { INVITE_DECLINE_REASONS, STAFF_EXIT_REASONS, WEEKDAYS } from '../domain/staff.js';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const idParam = z.object({ id: z.uuid() });

export const roleSchema = z.object({
  name: text(2, 40),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
});

export const roleUpdateSchema = roleSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

const staffFields = {
  fullName: text(2, 80),
  skills: z.array(z.uuid()).max(20),
  workingDays: z.array(z.enum(WEEKDAYS)).max(7),
};

export const inviteSchema = z.object({
  ...staffFields,
  email: z.email().max(200),
  roleId: z.uuid(),
});

export const staffUpdateSchema = z
  .object(staffFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const staffListQuery = z.object({
  status: z.enum(['invited', 'pending', 'active', 'inactive', 'removed', 'declined']).optional(),
  roleId: z.uuid().optional(),
  skill: z.uuid().optional(),
});

export const roleChangeSchema = z.object({ roleId: z.uuid(), note: text(3, 500).nullish() });

export const tokenSchema = z.object({ token: text(10, 200) });

const optionalNote = z
  .string()
  .trim()
  .max(500)
  .nullish()
  .transform((value) => value || null);

// "Other" needs a few words to explain it.
const explained = (value: { reason: string | null; note: string | null }) =>
  value.reason !== 'other' || Boolean(value.note);

export const staffExitSchema = z
  .object({
    reason: z
      .enum(STAFF_EXIT_REASONS)
      .nullish()
      .transform((v) => v ?? null),
    note: optionalNote,
  })
  .refine(explained, { message: 'Write a short note for "other".', path: ['note'] });

export const declineInviteSchema = z
  .object({ token: text(10, 200), reason: z.enum(INVITE_DECLINE_REASONS), note: optionalNote })
  .refine(explained, { message: 'Write a short note for "other".', path: ['note'] });

// What a member of staff can change about themselves. Skills and role stay with the agency.
export const ownProfileSchema = z
  .object({ fullName: staffFields.fullName, workingDays: staffFields.workingDays })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const keySchema = z.object({ key: z.string().min(10).max(300) });

export const requestListQuery = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() });

export const teamSchema = z.object({
  team: z
    .array(z.object({ staffId: z.uuid(), lead: z.boolean().default(false) }))
    .min(1)
    .max(10),
});

export const replaceSchema = z.object({ staffId: z.uuid() });

export const jobParam = z.object({ jobId: z.uuid() });
export const assignmentParams = z.object({ jobId: z.uuid(), assignmentId: z.uuid() });
export const taskParams = z.object({ jobId: z.uuid(), taskId: z.uuid() });

export const declineSchema = z.object({ reason: text(3, 300) });

const key = z.string().min(10).max(300);

export const tasksSchema = z.object({
  tasks: z
    .array(
      z.object({
        title: text(2, 120),
        estimateMinutes: z
          .number()
          .int()
          .min(5)
          .max(24 * 60)
          .nullable()
          .default(null),
      }),
    )
    .min(1)
    .max(30),
});

export const tickSchema = z.object({
  done: z.boolean(),
  note: text(1, 500)
    .nullish()
    .transform((v) => v ?? null),
  photo: key.nullish().transform((v) => v ?? null),
});

export const progressSchema = z.object({ note: text(2, 1000), photos: z.array(key).max(10).default([]) });

export const submitWorkSchema = z.object({
  note: text(3, 1000)
    .nullish()
    .transform((v) => v ?? null),
  photos: z.array(key).min(1).max(20),
});

export const problemSchema = z.object({ body: text(5, 1000) });

export const reviewNoteSchema = z.object({
  note: text(3, 1000)
    .nullish()
    .transform((v) => v ?? null),
});
export const returnSchema = z.object({ note: text(3, 1000) });

export const earningsQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [7, 30, 90, 365].includes(value), 'Choose 7, 30, 90 or 365 days.')
    .default(30),
});

export const statementQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12.'),
  format: z.enum(['json', 'csv']).default('json'),
});

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12.');

// A calendar month, or else the last 7, 30, 90 or 365 days.
export const financeWindowQuery = z.object({
  month: month.optional(),
  days: earningsQuery.shape.days,
});

export const financeExportQuery = z.object({ month });

export const noteSchema = z.object({
  body: text(3, 1000),
  jobId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
});
