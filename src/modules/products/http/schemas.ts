import { z } from 'zod';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

export const idParam = z.object({ id: z.uuid() });
export const vendorParam = z.object({ vendorId: z.uuid() });
export const imageParams = z.object({ id: z.uuid(), imageId: z.uuid() });

const fields = {
  name: text(2, 120),
  // A shop category slug; the catalog checks it is open.
  category: z.string().trim().min(1).max(80).nullable(),
  description: optional(3000),
  specifications: z.array(z.object({ label: text(1, 60), value: text(1, 200) })).max(30),
  sku: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/, 'Use letters, numbers, dots, dashes or underscores.')
    .nullable(),
  // Up to ₦100,000,000.
  priceKobo: z.number().int().min(100).max(10_000_000_000).nullable(),
  stock: z.number().int().min(0).max(1_000_000),
  lowStockAt: z.number().int().min(0).max(100_000),
};

export const createSchema = z.object(fields).partial().extend({ name: fields.name });

export const updateSchema = z
  .object(fields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

// The inventory screen: price, stock and alert level only.
export const stockSchema = z
  .object({ priceKobo: fields.priceKobo, stock: fields.stock, lowStockAt: fields.lowStockAt })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export const listQuery = z.object({
  status: z.enum(['draft', 'in_review', 'active', 'inactive', 'rejected']).optional(),
  stock: z.enum(['low', 'out']).optional(),
});

export const uploadSchema = z.object({
  contentType: z.string().trim().min(3).max(100),
  size: z.number().int().positive(),
});

export const keySchema = z.object({ key: z.string().min(10).max(300) });

export const rejectSchema = z.object({ note: text(3, 1000) });

const point = {
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
};

export const searchQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  minKobo: z.coerce.number().int().min(0).optional(),
  maxKobo: z.coerce.number().int().min(0).optional(),
  vendorId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(60).default(24),
});

export const nearbyQuery = z.object({
  ...point,
  radiusKm: z.coerce.number().min(1).max(100).default(25),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const homeQuery = z.object(point).partial();

export const queueQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });
