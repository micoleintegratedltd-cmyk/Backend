import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';

export const decisionFilter = z.object({
  subjectId: z.uuid().optional(),
  adminId: z.uuid().optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
