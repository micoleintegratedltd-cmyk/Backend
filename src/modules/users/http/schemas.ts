import { z } from 'zod';
import { ROLES } from '../../../shared/kernel/index.js';

export const idParam = z.object({ id: z.uuid() });

export const findQuery = z.object({ email: z.email().max(254) });

export const listQuery = z.object({
  role: z.enum(ROLES).optional(),
  status: z.enum(['pending_verification', 'active', 'suspended']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const suspendSchema = z.object({ reason: z.string().trim().min(3).max(500) });
