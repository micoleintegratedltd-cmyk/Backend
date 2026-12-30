import { z } from 'zod';
import { CUSTOMER_TAGS, PROVIDER_TAGS } from '../domain/review.js';

const stars = z.number().int().min(1).max(5);
const key = z.string().min(10).max(300);

export const idParam = z.object({ id: z.uuid() });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

const common = {
  jobId: z.uuid(),
  overall: stars,
  text: z
    .string()
    .trim()
    .max(2000)
    .nullable()
    .optional()
    .transform((value) => value || null),
};

// Customers rate the artisan on four aspects too, and can add photos and a voice note.
export const customerReviewSchema = z.object({
  ...common,
  aspects: z.object({ quality: stars, punctuality: stars, communication: stars, value: stars }),
  tags: z.array(z.enum(PROVIDER_TAGS)).max(PROVIDER_TAGS.length).default([]),
  photos: z.array(key).max(5).default([]),
  voiceNote: z
    .object({ key, seconds: z.number().int().min(1).max(300) })
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

export const providerReviewSchema = z.object({
  ...common,
  tags: z.array(z.enum(CUSTOMER_TAGS)).max(CUSTOMER_TAGS.length).default([]),
});

export const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  before: z.coerce.date().optional(),
});

export const platformRatingSchema = z.object({
  jobId: z.uuid(),
  stars: z.number().int().min(1).max(5),
  comment: z
    .string()
    .trim()
    .max(1000)
    .nullish()
    .transform((value) => value || null),
});
