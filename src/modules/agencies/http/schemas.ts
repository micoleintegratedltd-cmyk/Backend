import { z } from 'zod';
import { PERMISSIONS } from '../domain/roles.js';
import { WEEKDAYS } from '../domain/staff.js';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const idParam = z.object({ id: z.uuid() });

export const roleSchema = z.object({
  name: text(2, 40),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
});

export const roleUpdateSchema = roleSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

const staffFields = {
  fullName: text(2, 80),
  skills: z.array(z.uuid()).max(20),
  workingDays: z.array(z.enum(WEEKDAYS)).max(7),
};

export const inviteSchema = z.object({
  ...staffFields,
  email: z.email().max(200),
  roleId: z.uuid(),
});

export const staffUpdateSchema = z
  .object(staffFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const staffListQuery = z.object({
  status: z.enum(['invited', 'pending', 'active', 'inactive', 'removed']).optional(),
  roleId: z.uuid().optional(),
  skill: z.uuid().optional(),
});

export const roleChangeSchema = z.object({ roleId: z.uuid(), note: text(3, 500).nullish() });

export const tokenSchema = z.object({ token: text(10, 200) });

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const keySchema = z.object({ key: z.string().min(10).max(300) });

export const requestListQuery = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() });
