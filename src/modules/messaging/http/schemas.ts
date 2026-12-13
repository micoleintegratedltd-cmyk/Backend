import { z } from 'zod';

export const idParam = z.object({ id: z.uuid() });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const openSchema = z.object({ projectId: z.uuid(), providerId: z.uuid().optional() });

export const pageQuery = z.object({
  before: z.uuid().optional(),
  after: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const sendSchema = z
  .object({
    body: z
      .string()
      .trim()
      .max(4000)
      .nullable()
      .optional()
      .transform((value) => value || null),
    attachmentKey: z
      .string()
      .min(10)
      .max(300)
      .nullable()
      .optional()
      .transform((value) => value ?? null),
  })
  .refine((value) => value.body !== null || value.attachmentKey !== null, {
    message: 'Write a message or add a file.',
    path: ['body'],
  });

export const readSchema = z.object({ messageId: z.uuid().optional() });
