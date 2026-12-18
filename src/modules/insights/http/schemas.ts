import { z } from 'zod';

export const reportQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [7, 30, 90].includes(value), 'Choose 7, 30 or 90 days.')
    .default(30),
});
