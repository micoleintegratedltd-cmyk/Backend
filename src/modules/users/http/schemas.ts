import { z } from 'zod';

export const idParam = z.object({ id: z.uuid() });

export const findQuery = z.object({ email: z.email().max(254) });

export const suspendSchema = z.object({ reason: z.string().trim().min(3).max(500) });
