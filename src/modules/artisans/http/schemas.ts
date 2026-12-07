import { z } from 'zod';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';
import { TRAVEL_RADII_KM, WEEKDAYS } from '../domain/profile.js';
import { DOCUMENT_KINDS } from '../domain/documents.js';
import { GENDERS, ID_DOCUMENT_TYPES } from '../domain/verification.js';

const hasChanges = (value: object) => Object.keys(value).length > 0;
const NO_CHANGES = 'Send at least one field to change.';
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM.');
const label = z.string().trim().min(2).max(60);

export const idParam = z.object({ id: z.uuid() });

export const point = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const attachSchema = z.object({ key: z.string().min(10).max(300) });

export const profileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    bio: z.string().trim().max(1000).nullable(),
    yearsOfExperience: z.number().int().min(0).max(70).nullable(),
    categoryId: z.uuid().nullable(),
    serviceIds: z.array(z.uuid()).max(30),
    customServices: z.array(label).max(10),
    startingPrice: z.number().int().min(500).max(100_000_000).nullable(),
    workingHours: z
      .array(z.object({ day: z.enum(WEEKDAYS), opens: time, closes: time }))
      .max(7)
      .refine((days) => days.every((d) => d.opens < d.closes), 'Opening time must be before closing time.')
      .refine((days) => new Set(days.map((d) => d.day)).size === days.length, 'List each day once.'),
    baseState: z.enum(NIGERIAN_STATES).nullable(),
    baseArea: z.string().trim().min(2).max(80).nullable(),
    basePoint: point.nullable(),
    serviceAreas: z.array(label).max(15),
    travelRadiusKm: z
      .number()
      .int()
      .refine((km) => (TRAVEL_RADII_KM as readonly number[]).includes(km), 'Pick 5, 10 or 20 km.')
      .nullable(),
    travelStateWide: z.boolean(),
  })
  .partial()
  .refine(hasChanges, NO_CHANGES);

export const portfolioSchema = z.object({
  key: z.string().min(10).max(300),
  caption: z
    .string()
    .trim()
    .max(140)
    .nullish()
    .transform((value) => value || null),
});

const name = z.string().trim().min(1).max(60);

export const verificationSchema = z
  .object({
    firstName: name,
    lastName: name,
    dateOfBirth: z.iso.date().refine((value) => value >= '1900-01-01', 'Enter a real date of birth.'),
    gender: z.enum(GENDERS).nullable(),
    alternatePhone: z
      .string()
      .trim()
      .regex(/^\+?\d{7,15}$/, 'Enter a valid phone number.')
      .nullable(),
    workshop: z
      .object({
        state: z.enum(NIGERIAN_STATES),
        area: z.string().trim().min(2).max(80),
        line: z.string().trim().min(3).max(200),
        landmark: z
          .string()
          .trim()
          .max(120)
          .nullish()
          .transform((value) => value || null),
        coordinates: point.nullish().transform((value) => value ?? null),
      })
      .nullable(),
    idType: z.enum(ID_DOCUMENT_TYPES).nullable(),
  })
  .partial()
  .refine(hasChanges, NO_CHANGES);

const base64Image = z.string().min(100).max(3_000_000);

export const kycSchema = z.object({
  nin: z
    .string()
    .trim()
    .regex(/^\d{11}$/, 'Your NIN is 11 digits.'),
  selfieImage: base64Image,
  livenessImages: z.array(base64Image).min(6).max(8),
});

export const userIdParam = z.object({ userId: z.uuid() });

export const documentSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  key: z.string().min(10).max(300),
  fileName: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((value) => value || null),
});

export const submitSchema = z.object({
  confirm: z.literal(true, { error: 'Confirm that these details are accurate to submit.' }),
});

export const queueQuery = z.object({
  status: z.enum(['submitted', 'approved', 'rejected', 'draft']).default('submitted'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const reviewSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    reason: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((value) => value || null),
  })
  .refine((value) => value.decision === 'approved' || value.reason, {
    path: ['reason'],
    message: 'Give the artisan a reason when rejecting.',
  });
