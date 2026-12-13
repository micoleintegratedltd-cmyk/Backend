import { z } from 'zod';

export const decisionFilter = z.object({
  subjectId: z.uuid().optional(),
  adminId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
