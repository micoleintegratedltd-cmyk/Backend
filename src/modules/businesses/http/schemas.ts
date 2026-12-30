import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';
import { TRAVEL_RADII_KM, WEEKDAYS } from '../domain/business.js';
import { PRICE_UNITS } from '../domain/offering.js';

const hasChanges = (value: object) => Object.keys(value).length > 0;
const NO_CHANGES = 'Send at least one field to change.';
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM.');
const label = z.string().trim().min(2).max(60);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

export const idParam = z.object({ id: z.uuid() });
export const photoParams = z.object({ id: z.uuid(), photoId: z.uuid() });

const point = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const attachSchema = z.object({ key: z.string().min(10).max(300) });

export const businessSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1500).nullable(),
    categoryId: z.uuid().nullable(),
    foundedYear: z.number().int().min(1900).max(2100).nullable(),
    contact: z
      .object({
        phone: z
          .string()
          .trim()
          .regex(/^\+?\d{7,15}$/, 'Enter a valid phone number.')
          .nullable(),
        email: z.email().max(200).nullable(),
        address: z.string().trim().min(5).max(200).nullable(),
      })
      .partial()
      .refine(hasChanges, NO_CHANGES),
    baseState: z.enum(NIGERIAN_STATES).nullable(),
    baseArea: z.string().trim().min(2).max(80).nullable(),
    basePoint: point.nullable(),
    serviceAreas: z.array(label).max(30),
    travelRadiusKm: z
      .number()
      .int()
      .refine((km) => (TRAVEL_RADII_KM as readonly number[]).includes(km), 'Pick 10 or 25 km.')
      .nullable(),
    travelStateWide: z.boolean(),
    workingHours: z
      .array(z.object({ day: z.enum(WEEKDAYS), opens: time, closes: time }))
      .max(7)
      .refine((days) => days.every((d) => d.opens < d.closes), 'Opening time must be before closing time.')
      .refine((days) => new Set(days.map((d) => d.day)).size === days.length, 'List each day once.'),
  })
  .partial()
  .refine(hasChanges, NO_CHANGES);

export const portfolioSchema = z.object({
  key: z.string().min(10).max(300),
  caption: optionalText(140),
});

const offeringFields = {
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().max(1500).nullable(),
  included: z.array(z.string().trim().min(2).max(80)).max(15),
  startingPrice: z.number().int().min(500).max(100_000_000).nullable(),
  priceUnit: z.enum(PRICE_UNITS).nullable(),
  duration: optionalText(40),
  serviceAreas: z.array(label).max(30),
};

export const newOfferingSchema = z.object({
  categoryId: z.uuid(),
  serviceId: z.uuid(),
  ...z.object(offeringFields).partial().shape,
});

export const offeringSchema = z
  .object({ categoryId: z.uuid(), serviceId: z.uuid(), ...offeringFields })
  .partial()
  .refine(hasChanges, NO_CHANGES);

export const offeringPhotoSchema = z.object({ key: z.string().min(10).max(300) });

export const adminQueueQuery = z.object({
  status: z.enum(['live', 'returned', 'rejected']).default('live'),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const adminDecisionSchema = z.object({ note: z.string().trim().min(5).max(500) });
