import { z } from 'zod';

export const idParam = z.object({ id: z.uuid() });

export const listQuery = z.object({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
