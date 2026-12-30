import { z } from 'zod';
import { MAX_FEATURED } from '../application/featured-service.js';
import { NIGERIAN_STATES } from '../../../shared/kernel/index.js';
import { AVAILABILITY, MAX_COMPARE, PROVIDER_TYPES } from '../domain/listing.js';

const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (value) =>
      typeof value === 'string'
        ? value
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
        : value,
    z.array(item),
  );

export const searchQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z.string().trim().max(80).optional(),
    serviceId: z.uuid().optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    state: z.enum(NIGERIAN_STATES).optional(),
    providerType: csv(z.enum(PROVIDER_TYPES)).optional(),
    verifiedOnly: z.stringbool().optional(),
    minRating: z.coerce.number().min(0).max(5).optional(),
    minPrice: z.coerce.number().int().min(0).optional(),
    maxPrice: z.coerce.number().int().min(0).optional(),
    availability: z.enum(AVAILABILITY).optional(),
    distanceKm: z.coerce.number().int().min(1).max(100).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional(),
  })
  .refine((value) => (value.lat === undefined) === (value.lng === undefined), {
    path: ['lat'],
    message: 'Send both lat and lng.',
  })
  .transform(({ lat, lng, providerType, ...rest }) => ({
    ...rest,
    latitude: lat,
    longitude: lng,
    providerTypes: providerType,
  }));

export const providerParam = z.object({ id: z.uuid() });

export const compareQuery = z.object({ ids: csv(z.uuid()).pipe(z.array(z.uuid()).min(2).max(MAX_COMPARE)) });

export const savedQuery = z.object({ category: z.string().trim().max(80).optional() });

export const statsQuery = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) });

// Admin's landing-page list, in the order to show it.
export const featuredSchema = z.object({ providerIds: z.array(z.uuid()).max(MAX_FEATURED) });
