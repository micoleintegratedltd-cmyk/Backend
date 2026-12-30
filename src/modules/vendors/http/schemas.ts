import { z } from 'zod';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');
const fee = z.number().int().min(0).max(100_000_000).nullable();

export const storeSchema = z
  .object({
    name: text(2, 100),
    description: optional(1000),
    // Shop category slugs; the catalog checks they are open.
    categories: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
    contact: z
      .object({
        phone: z
          .string()
          .trim()
          .regex(/^\+?\d{7,15}$/, 'Enter a valid phone number.')
          .nullable(),
        email: z.email().max(200).nullable(),
        address: optional(300),
      })
      .partial(),
    baseState: z.enum(NIGERIAN_STATES).nullable(),
    baseArea: optional(80),
    basePoint: z
      .object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })
      .nullable(),
    pickupHours: z
      .array(
        z.object({
          day: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
          opens: time,
          closes: time,
        }),
      )
      .max(7),
    offersPickup: z.boolean(),
    vatRegistered: z.boolean(),
    deliveryAreas: z.array(text(2, 60)).max(40),
    sameDayFeeKobo: fee,
    standardFeeKobo: fee,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const imageSchema = z.object({ key: z.string().min(10).max(300) });
