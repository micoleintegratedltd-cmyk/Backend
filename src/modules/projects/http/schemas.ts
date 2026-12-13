import { z } from 'zod';
import {
  DECLINE_REASONS,
  MAX_ATTACHMENTS,
  PROJECT_BUDGETS,
  PROJECT_TABS,
  TIME_SLOTS,
} from '../domain/project.js';

export const idParam = z.object({ id: z.uuid() });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

const date = z.iso.date();
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const createProjectSchema = z.object({
  categoryId: z.uuid(),
  serviceId: z.uuid().nullable().optional(),
  title: z.string().trim().min(3).max(120).nullable().optional(),
  description: z.string().trim().min(10).max(3000),
  siteAccess: optionalText(300),
  preferredDate: date.nullable().optional(),
  timeSlot: z.enum(TIME_SLOTS).optional(),
  budget: z.enum(PROJECT_BUDGETS).optional(),
  addressId: z.uuid().nullable().optional(),
  providerId: z.uuid().nullable().optional(),
  attachments: z
    .array(
      z.object({
        key: z.string().min(10).max(300),
        durationSeconds: z.number().int().min(1).max(600).nullable().optional(),
      }),
    )
    .max(MAX_ATTACHMENTS)
    .optional(),
});

export const editProjectSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().trim().min(10).max(3000),
    siteAccess: z.string().trim().max(300).nullable(),
    preferredDate: date.nullable(),
    timeSlot: z.enum(TIME_SLOTS),
    budget: z.enum(PROJECT_BUDGETS),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const requestFilter = z.object({ status: z.enum(['pending', 'all']).default('pending') });

export const declineSchema = z
  .object({ reason: z.enum(DECLINE_REASONS), note: z.string().trim().min(3).max(500).nullable().optional() })
  .refine((value) => value.reason !== 'other' || Boolean(value.note), {
    message: 'Write your reason.',
    path: ['note'],
  });

export const projectTab = z.object({
  tab: z
    .enum(Object.keys(PROJECT_TABS) as [keyof typeof PROJECT_TABS, ...(keyof typeof PROJECT_TABS)[]])
    .default('all'),
});
