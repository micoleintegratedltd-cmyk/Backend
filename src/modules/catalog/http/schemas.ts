import { z } from 'zod';

const name = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/[\p{L}\p{N}]/u, 'Use letters or numbers in the name.');
const sortOrder = z.number().int().min(0).max(10_000);

export const idParam = z.object({ id: z.uuid() });
export const slugParam = z.object({ slug: z.string().trim().min(1).max(80) });

export const createCategorySchema = z.object({
  name,
  description: z.string().trim().max(240).nullish(),
  groupId: z.uuid().nullish(),
  sortOrder: sortOrder.optional(),
  licenceRequired: z.boolean().optional(),
  fieldCheckRequired: z.boolean().optional(),
});

export const updateCategorySchema = z
  .object({
    name: name.optional(),
    description: z.string().trim().max(240).nullable().optional(),
    groupId: z.uuid().nullable().optional(),
    sortOrder: sortOrder.optional(),
    active: z.boolean().optional(),
    licenceRequired: z.boolean().optional(),
    fieldCheckRequired: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const createServiceSchema = z.object({ name, sortOrder: sortOrder.optional() });

export const updateServiceSchema = z
  .object({ name: name.optional(), sortOrder: sortOrder.optional(), active: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const createGroupSchema = z.object({ name, sortOrder: sortOrder.optional() });

export const updateGroupSchema = z
  .object({ name: name.optional(), sortOrder: sortOrder.optional(), active: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const createShopCategorySchema = z.object({ name, sortOrder: sortOrder.optional() });

export const updateShopCategorySchema = z
  .object({ name: name.optional(), sortOrder: sortOrder.optional(), active: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const imageUploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const categoryImageSchema = z.object({ key: z.string().min(10).max(300).nullable() });
