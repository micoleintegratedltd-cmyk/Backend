import { z } from 'zod';
import { cursorField } from '../../../shared/http/paging.js';
import { ADMIN_ROLES, ROLES } from '../../../shared/kernel/index.js';

export const idParam = z.object({ id: z.uuid() });

export const findQuery = z.object({ email: z.email().max(254) });

export const listQuery = z.object({
  role: z.enum(ROLES).optional(),
  // Only admins holding this admin role.
  adminRole: z.enum(ADMIN_ROLES).optional(),
  status: z.enum(['pending_verification', 'active', 'suspended']).optional(),
  // Only read-only accounts.
  restricted: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  cursor: cursorField,
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const reason = z.string().trim().min(3).max(500);

// Without days the suspension lasts until admin lifts it.
export const suspendSchema = z.object({ reason, days: z.number().int().min(1).max(90).optional() });

export const restrictSchema = z.object({ reason });

export const noteSchema = z.object({ body: z.string().trim().min(3).max(2000) });

export const adminRolesSchema = z.object({
  roles: z.array(z.enum(ADMIN_ROLES)).min(1).max(ADMIN_ROLES.length),
});

export const renameSchema = z.object({ fullName: z.string().trim().min(2).max(120) });
