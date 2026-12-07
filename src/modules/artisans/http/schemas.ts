import { z } from 'zod';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';
import { TRAVEL_RADII_KM, WEEKDAYS } from '../domain/profile.js';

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
