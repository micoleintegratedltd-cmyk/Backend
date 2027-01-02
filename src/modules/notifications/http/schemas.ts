import { z } from 'zod';
import { DELIVERY_CHANNELS } from '../domain/delivery.js';

export const idParam = z.object({ id: z.uuid() });

export const listQuery = z.object({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const deviceTokenSchema = z.object({ token: z.string().trim().min(20).max(4096) });

export const deviceSchema = deviceTokenSchema.extend({ platform: z.enum(['android', 'ios', 'web']) });

// One group of failed copies: a notice type and the channel it failed on.
export const failureGroupSchema = z.object({
  type: z.string().trim().min(1).max(100),
  channel: z.enum(DELIVERY_CHANNELS),
});
