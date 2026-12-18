import { Prisma, type Database } from '../../../shared/database/index.js';
import type { GeoPoint } from '../../../shared/kernel/index.js';
import { TRAVEL_RADII_KM } from '../../artisans/index.js';
import {
  lagosClock,
  type ListingPlan,
  type ProviderListing,
  type SearchCriteria,
  type SearchHit,
  type WorkingDay,
} from '../domain/listing.js';
import type { ListingInput, ListingRepository } from '../domain/repositories.js';

// How far away an artisan who covers the whole state can be and still count as being in the same state.
const PREFILTER_METERS = 150_000;
// How far we assume a "travels anywhere in the state" artisan will go when we don't know the customer's
// state.
const STATE_WIDE_FALLBACK_METERS = 50_000;
// The widest travel radius an artisan can choose. Using a fixed limit lets this part of the query use the map
// index.
const MAX_TRAVEL_RADIUS_METERS = Math.max(...TRAVEL_RADII_KM) * 1000;
// Must be above 0.6: that way "plumber" still finds "plumbing" (0.625), but "woodworks" no longer matches
// "works" (0.6).
const MIN_WORD_SIMILARITY = 0.6;

interface ListingRow {
  provider_id: string;
  full_name: string;
  photo_key: string | null;
  provider_type: ProviderListing['providerType'];
  category_id: string | null;
  category_slug: string | null;
  category_name: string | null;
  service_ids: string[];
  service_names: string[];
  bio: string | null;
  years_of_experience: number | null;
  starting_price: number | null;
  working_hours: WorkingDay[];
  base_state: string | null;
  base_area: string | null;
  service_areas: string[];
  latitude: number | null;
  longitude: number | null;
  travel_radius_km: number | null;
  travel_state_wide: boolean;
  verified: boolean;
  verified_at: Date | null;
  id_verified: boolean;
  plan: string;
  rating: number;
  review_count: number;
  completed_jobs: number;
  member_since: Date;
  distance_m: number | null;
}

// Plus first, then Premium, then everyone else.
const PLAN_RANK = Prisma.sql`CASE l.plan WHEN 'plus' THEN 2 WHEN 'premium' THEN 1 ELSE 0 END`;

const toPlan = (plan: string): ListingPlan => (plan === 'plus' || plan === 'premium' ? plan : 'free');

const COLUMNS = Prisma.sql`
  l.provider_id, l.full_name, l.photo_key, l.provider_type::text AS provider_type, l.category_id::text AS category_id,
  l.category_slug, l.category_name, l.service_ids::text[] AS service_ids, l.service_names, l.bio, l.years_of_experience,
  l.starting_price, l.working_hours, l.base_state, l.base_area, l.service_areas,
  ST_Y(l.location::geometry) AS latitude, ST_X(l.location::geometry) AS longitude,
  l.travel_radius_km, l.travel_state_wide, l.verified, l.verified_at, l.id_verified, l.plan,
  l.rating, l.review_count, l.completed_jobs, l.member_since`;

const geography = (point: GeoPoint) =>
  Prisma.sql`ST_SetSRID(ST_MakePoint(${point.longitude}::float8, ${point.latitude}::float8), 4326)::geography`;

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const toHit = (row: ListingRow): SearchHit => ({
  listing: {
    providerId: row.provider_id,
    fullName: row.full_name,
    photoKey: row.photo_key,
    providerType: row.provider_type,
    categoryId: row.category_id,
    categorySlug: row.category_slug,
    categoryName: row.category_name,
    serviceIds: row.service_ids,
    serviceNames: row.service_names,
    bio: row.bio,
    yearsOfExperience: row.years_of_experience,
    startingPrice: row.starting_price,
    workingHours: row.working_hours,
    baseState: row.base_state,
    baseArea: row.base_area,
    serviceAreas: row.service_areas,
    location:
      row.latitude !== null && row.longitude !== null
        ? { latitude: row.latitude, longitude: row.longitude }
        : null,
    travelRadiusKm: row.travel_radius_km,
    travelStateWide: row.travel_state_wide,
    verified: row.verified,
    verifiedAt: row.verified_at,
    idVerified: row.id_verified,
    plan: toPlan(row.plan),
    rating: Number(row.rating),
    reviewCount: row.review_count,
    completedJobs: row.completed_jobs,
    memberSince: row.member_since,
  },
  distanceKm: row.distance_m === null ? null : Math.round(Number(row.distance_m) / 100) / 10,
});

// Reads and writes the search copy. It uses raw SQL because Prisma's client can't handle PostGIS geography
// columns. Every value is passed as a bound parameter, never pasted into the SQL.
export class PrismaListingRepository implements ListingRepository {
  constructor(private readonly db: Database) {}

  async upsert(listing: ListingInput): Promise<void> {
    const location = listing.location ? geography(listing.location) : Prisma.sql`NULL`;
    const days = listing.workingHours.map((day) => day.day);
    await this.db.client.$executeRaw`
      INSERT INTO discovery.provider_listings (
        provider_id, full_name, photo_key, provider_type, category_id, category_slug, category_name,
        service_ids, service_names, bio, years_of_experience, starting_price, working_hours, working_days,
        base_state, base_area, service_areas, location, travel_radius_km, travel_state_wide,
        verified, verified_at, id_verified, plan, search_document, member_since, updated_at
      ) VALUES (
        ${listing.providerId}::uuid, ${listing.fullName}, ${listing.photoKey},
        ${listing.providerType}::discovery.provider_type, ${listing.categoryId}::uuid, ${listing.categorySlug},
        ${listing.categoryName}, ${listing.serviceIds}::uuid[], ${listing.serviceNames}::text[], ${listing.bio},
        ${listing.yearsOfExperience}::int, ${listing.startingPrice}::int, ${JSON.stringify(listing.workingHours)}::jsonb,
        ${days}::text[], ${listing.baseState}, ${listing.baseArea}, ${listing.serviceAreas}::text[], ${location},
        ${listing.travelRadiusKm}::int, ${listing.travelStateWide}, ${listing.verified}, ${listing.verifiedAt},
        ${listing.idVerified}, ${listing.plan}, ${listing.searchDocument}, ${listing.memberSince}, now()
      )
      ON CONFLICT (provider_id) DO UPDATE SET
        full_name = EXCLUDED.full_name, photo_key = EXCLUDED.photo_key, provider_type = EXCLUDED.provider_type,
        category_id = EXCLUDED.category_id, category_slug = EXCLUDED.category_slug,
        category_name = EXCLUDED.category_name, service_ids = EXCLUDED.service_ids,
        service_names = EXCLUDED.service_names, bio = EXCLUDED.bio,
        years_of_experience = EXCLUDED.years_of_experience, starting_price = EXCLUDED.starting_price,
        working_hours = EXCLUDED.working_hours, working_days = EXCLUDED.working_days,
        base_state = EXCLUDED.base_state, base_area = EXCLUDED.base_area, service_areas = EXCLUDED.service_areas,
        location = EXCLUDED.location, travel_radius_km = EXCLUDED.travel_radius_km,
        travel_state_wide = EXCLUDED.travel_state_wide, verified = EXCLUDED.verified,
        verified_at = EXCLUDED.verified_at, id_verified = EXCLUDED.id_verified, plan = EXCLUDED.plan,
        search_document = EXCLUDED.search_document, member_since = EXCLUDED.member_since, updated_at = now()`;
    await this.syncStats(listing.providerId);
  }

  async setRating(providerId: string, rating: number, reviewCount: number, at: Date): Promise<void> {
    await this.db.client.providerStats.upsert({
      where: { providerId },
      create: { providerId, rating, reviewCount, updatedAt: at },
      update: { rating, reviewCount, updatedAt: at },
    });
    await this.syncStats(providerId);
  }

  async addCompletedJob(providerId: string, at: Date): Promise<void> {
    await this.db.client.providerStats.upsert({
      where: { providerId },
      create: { providerId, completedJobs: 1, updatedAt: at },
      update: { completedJobs: { increment: 1 }, updatedAt: at },
    });
    await this.syncStats(providerId);
  }

  // Copies the artisan's rating and job count onto their listing, if they have one.
  private async syncStats(providerId: string): Promise<void> {
    await this.db.client.$executeRaw`
      UPDATE discovery.provider_listings l
      SET rating = s.rating, review_count = s.review_count, completed_jobs = s.completed_jobs
      FROM discovery.provider_stats s
      WHERE s.provider_id = l.provider_id AND l.provider_id = ${providerId}::uuid`;
  }

  async remove(providerId: string): Promise<void> {
    await this.db.client
      .$executeRaw`DELETE FROM discovery.provider_listings WHERE provider_id = ${providerId}::uuid`;
  }

  removeAllExcept(providerIds: string[]): Promise<number> {
    return this.db.client.$executeRaw`
      DELETE FROM discovery.provider_listings WHERE NOT (provider_id = ANY(${providerIds}::uuid[]))`;
  }

  async search(criteria: SearchCriteria): Promise<SearchHit[]> {
    const point = criteria.point ? geography(criteria.point) : null;
    const where = this.conditions(criteria, point);
    const distance = point ? Prisma.sql`ST_Distance(l.location, ${point})` : Prisma.sql`NULL::float8`;
    const rows = await this.db.client.$queryRaw<ListingRow[]>`
      SELECT ${COLUMNS}, ${distance} AS distance_m
      FROM discovery.provider_listings l
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY ${PLAN_RANK} DESC, l.verified DESC, l.rating DESC, distance_m ASC NULLS LAST, l.provider_id
      LIMIT ${criteria.limit}`;
    return rows.map(toHit);
  }

  async findMany(providerIds: string[], from: GeoPoint | null): Promise<SearchHit[]> {
    if (providerIds.length === 0) return [];
    const distance = from
      ? Prisma.sql`ST_Distance(l.location, ${geography(from)})`
      : Prisma.sql`NULL::float8`;
    const rows = await this.db.client.$queryRaw<ListingRow[]>`
      SELECT ${COLUMNS}, ${distance} AS distance_m
      FROM discovery.provider_listings l
      WHERE l.provider_id = ANY(${providerIds}::uuid[])`;
    const byId = new Map(rows.map((row) => [row.provider_id, toHit(row)]));
    return providerIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  }

  private conditions(criteria: SearchCriteria, point: Prisma.Sql | null): Prisma.Sql[] {
    const where: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (criteria.text) {
      const text = criteria.text.toLowerCase();
      where.push(Prisma.sql`(word_similarity(${text}, l.search_document) > ${MIN_WORD_SIMILARITY}
        OR l.search_document LIKE ${`%${escapeLike(text)}%`})`);
    }
    if (criteria.categoryId) where.push(Prisma.sql`l.category_id = ${criteria.categoryId}::uuid`);
    if (criteria.excludeIds.length > 0) {
      where.push(Prisma.sql`NOT (l.provider_id = ANY(${criteria.excludeIds}::uuid[]))`);
    }
    if (criteria.serviceId) where.push(Prisma.sql`${criteria.serviceId}::uuid = ANY(l.service_ids)`);
    if (criteria.providerTypes.length > 0) {
      where.push(Prisma.sql`l.provider_type::text = ANY(${criteria.providerTypes}::text[])`);
    }
    if (criteria.verifiedOnly) where.push(Prisma.sql`l.verified`);
    if (criteria.minRating !== null) where.push(Prisma.sql`l.rating >= ${criteria.minRating}::float8`);
    if (criteria.minPrice !== null) where.push(Prisma.sql`l.starting_price >= ${criteria.minPrice}::int`);
    if (criteria.maxPrice !== null) where.push(Prisma.sql`l.starting_price <= ${criteria.maxPrice}::int`);
    where.push(...this.availability(criteria));

    if (point) {
      const stateWide = criteria.state
        ? Prisma.sql`l.base_state = ${criteria.state} AND ST_DWithin(l.location, ${point}, ${PREFILTER_METERS})`
        : Prisma.sql`ST_DWithin(l.location, ${point}, ${STATE_WIDE_FALLBACK_METERS})`;
      where.push(Prisma.sql`((l.travel_state_wide AND ${stateWide})
        OR (l.travel_radius_km IS NOT NULL AND ST_DWithin(l.location, ${point}, ${MAX_TRAVEL_RADIUS_METERS})
          AND ST_DWithin(l.location, ${point}, l.travel_radius_km * 1000)))`);
      if (criteria.maxDistanceKm !== null) {
        where.push(Prisma.sql`ST_DWithin(l.location, ${point}, ${criteria.maxDistanceKm * 1000})`);
      }
    } else if (criteria.state) {
      where.push(Prisma.sql`l.base_state = ${criteria.state}`);
    }
    return where;
  }

  private availability(criteria: SearchCriteria): Prisma.Sql[] {
    const { day, time } = lagosClock(criteria.now);
    switch (criteria.availability) {
      case 'today':
        return [Prisma.sql`${day} = ANY(l.working_days)`];
      case 'this_weekend':
        return [Prisma.sql`l.working_days && ARRAY['sat', 'sun']::text[]`];
      case 'next_7_days':
        return [Prisma.sql`cardinality(l.working_days) > 0`];
      case 'emergency':
        return [
          Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements(l.working_hours) d
            WHERE d->>'day' = ${day} AND d->>'opens' <= ${time} AND d->>'closes' > ${time})`,
        ];
      default:
        return [];
    }
  }
}
