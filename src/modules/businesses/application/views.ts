import type { CatalogApi } from '../../catalog/index.js';
import { missingDetails, missingLocations, type Business, type PortfolioPhoto } from '../domain/business.js';
import { missingForPublish, type Offering } from '../domain/offering.js';
import type { OfferingService } from './offering-service.js';
import type { BusinessProfileService } from './profile-service.js';

export interface ViewDeps {
  catalog: CatalogApi;
  profiles: BusinessProfileService;
  offerings: OfferingService;
}

type Step = 'done' | 'next' | 'todo' | 'optional' | 'locked';

// The five page-building steps with how far each one is, and the profile percentage shown on the overview.
export function setupProgress(business: Business, offerings: Offering[], portfolio: number) {
  const details = missingDetails(business).length === 0;
  const services = offerings.some((o) => o.status === 'live' || missingForPublish(o).length === 0);
  const locations = missingLocations(business).length === 0;
  const live = business.status === 'live';
  const steps: Record<'details' | 'services' | 'locations' | 'portfolio' | 'preview', Step> = {
    details: details ? 'done' : 'next',
    services: services ? 'done' : details ? 'next' : 'todo',
    locations: locations ? 'done' : details && services ? 'next' : 'todo',
    portfolio: portfolio > 0 ? 'done' : 'optional',
    preview: live ? 'done' : details && services && locations ? 'next' : 'locked',
  };
  const done = [details, services, locations, portfolio > 0, live].filter(Boolean).length;
  return { steps, completeness: Math.round((done / 5) * 100) };
}

// What the owner sees of their own business, with the setup checklist from the dashboard.
export async function describeBusiness(deps: ViewDeps, business: Business) {
  const [category, logoUrl, offerings, portfolio] = await Promise.all([
    business.categoryId ? deps.catalog.getCategory(business.categoryId) : null,
    deps.profiles.fileUrl(business.logoKey),
    deps.offerings.list(business.ownerId),
    deps.profiles.listPortfolio(business.ownerId),
  ]);
  const progress = setupProgress(business, offerings, portfolio.length);
  return {
    type: business.type,
    name: business.name,
    logoUrl,
    description: business.description,
    category,
    foundedYear: business.foundedYear,
    contact: business.contact,
    locations: {
      state: business.baseState,
      area: business.baseArea,
      point: business.basePoint,
      areas: business.serviceAreas,
      travelRadiusKm: business.travelRadiusKm,
      travelStateWide: business.travelStateWide,
    },
    workingHours: business.workingHours,
    status: business.status,
    publishedAt: business.publishedAt,
    verifiedAt: business.verifiedAt,
    plan: business.plan,
    counts: {
      services: offerings.length,
      liveServices: offerings.filter((o) => o.status === 'live').length,
      portfolio: portfolio.length,
    },
    setup: progress.steps,
    completeness: progress.completeness,
    missingForPublish: [...missingDetails(business), ...missingLocations(business)],
    checklist: [
      { step: 'account', status: 'done' },
      { step: 'business_page', status: business.status === 'live' ? 'done' : 'next' },
      {
        step: 'verification',
        status: business.verifiedAt ? 'done' : business.status === 'live' ? 'next' : 'locked',
      },
      {
        step: 'premium',
        status: business.plan !== 'free' ? 'done' : business.verifiedAt ? 'next' : 'locked',
      },
    ],
  };
}

export async function describeOffering(deps: ViewDeps, offering: Offering) {
  const [category, [service], photos] = await Promise.all([
    deps.catalog.getCategory(offering.categoryId),
    deps.catalog.getServices([offering.serviceId]),
    Promise.all(
      offering.photos.map(async (photo) => ({ id: photo.id, url: await deps.offerings.fileUrl(photo.key) })),
    ),
  ]);
  return {
    id: offering.id,
    title: offering.title,
    category,
    subcategory: service ?? null,
    description: offering.description,
    included: offering.included,
    startingPrice: offering.startingPrice,
    priceUnit: offering.priceUnit,
    duration: offering.duration,
    serviceAreas: offering.serviceAreas,
    photos,
    status: offering.status,
    reviewNote: offering.reviewNote,
    reviewedAt: offering.reviewedAt,
    publishedAt: offering.publishedAt,
    missingForPublish: missingForPublish(offering),
    updatedAt: offering.updatedAt,
  };
}

export async function describePortfolio(profiles: BusinessProfileService, photos: PortfolioPhoto[]) {
  return Promise.all(
    photos.map(async (photo) => ({
      id: photo.id,
      caption: photo.caption,
      url: await profiles.fileUrl(photo.key),
      createdAt: photo.createdAt,
    })),
  );
}

// What customers will see once the page is live: the preview step before publishing.
export async function describePreview(deps: ViewDeps, business: Business) {
  const [category, logoUrl, offerings, portfolio] = await Promise.all([
    business.categoryId ? deps.catalog.getCategory(business.categoryId) : null,
    deps.profiles.fileUrl(business.logoKey),
    deps.offerings.list(business.ownerId),
    deps.profiles.listPortfolio(business.ownerId),
  ]);
  const shown = offerings.filter((o) => o.status === 'live' || missingForPublish(o).length === 0);
  return {
    name: business.name,
    logoUrl,
    category,
    area: business.baseArea,
    state: business.baseState,
    foundedYear: business.foundedYear,
    description: business.description,
    services: shown.map((o) => ({
      id: o.id,
      title: o.title,
      startingPrice: o.startingPrice,
      priceUnit: o.priceUnit,
      duration: o.duration,
    })),
    serviceAreas: business.serviceAreas,
    portfolio: await describePortfolio(deps.profiles, portfolio),
    readyToPublish: setupProgress(business, offerings, portfolio.length).steps.preview !== 'locked',
  };
}
