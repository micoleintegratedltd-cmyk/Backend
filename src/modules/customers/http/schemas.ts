import { z } from 'zod';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';
import { BUDGET_BANDS, GENDERS, LANGUAGES, PROVIDER_TYPES } from '../domain/profile.js';

const hasChanges = (value: object) => Object.keys(value).length > 0;
const NO_CHANGES = 'Send at least one field to change.';
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM.');

export const idParam = z.object({ id: z.uuid() });

export const profileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    dateOfBirth: z.iso
      .date()
      .refine((value) => value >= '1900-01-01', 'Enter a real date of birth.')
      .nullable()
      .optional(),
    gender: z.enum(GENDERS).nullable().optional(),
    preferredLanguage: z.enum(LANGUAGES).nullable().optional(),
    otherLanguages: z.array(z.enum(LANGUAGES)).max(LANGUAGES.length).optional(),
  })
  .refine(hasChanges, NO_CHANGES);

export const photoUploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const photoAttachSchema = z.object({ key: z.string().min(10).max(300) });

export const preferencesSchema = z.object({
  categoryIds: z.array(z.uuid()).max(50),
  providerTypes: z.array(z.enum(PROVIDER_TYPES)).max(PROVIDER_TYPES.length).default([]),
  budgetBand: z.enum(BUDGET_BANDS).nullable().default(null),
});

const coordinates = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

const addressFields = {
  label: z.string().trim().min(1).max(40),
  state: z.enum(NIGERIAN_STATES),
  area: z.string().trim().min(2).max(80),
  line: z.string().trim().min(3).max(200),
  landmark: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((value) => value || null),
  coordinates: coordinates.nullish().transform((value) => value ?? null),
  makeDefault: z.boolean().optional(),
};

export const addressSchema = z.object({ ...addressFields, label: addressFields.label.default('Home') });
export const addressUpdateSchema = z.object(addressFields).partial().refine(hasChanges, NO_CHANGES);

export const notificationsSchema = z
  .object({
    inApp: z.boolean(),
    email: z.boolean(),
    sms: z.boolean(),
    whatsapp: z.boolean(),
    quietHours: z
      .object({
        enabled: z.boolean(),
        from: time.nullable().default(null),
        to: time.nullable().default(null),
      })
      .default({ enabled: false, from: null, to: null }),
  })
  .refine(
    ({ quietHours }) =>
      !quietHours.enabled || (quietHours.from && quietHours.to && quietHours.from !== quietHours.to),
    { path: ['quietHours'], message: 'Pick different start and end times for quiet hours.' },
  );
