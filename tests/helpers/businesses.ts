import { JPEG } from '../doubles/in-memory-object-storage.js';
import { category } from './artisans.js';
import type { Harness } from './harness.js';
import { bearer, signUpVerified, verifyPhone, type SignedInUser } from './identity.js';
import { NEAR, nextPhone } from './marketplace.js';

export const BUSINESS_DETAILS = {
  name: 'OceanClean Facility Services',
  description:
    'Deep cleaning, office cleaning and post-construction cleaning for homes and offices across Lagos.',
  foundedYear: 2019,
  contact: { phone: '08031234417', email: 'hello@oceanclean.ng', address: '14 Admiralty Way, Lekki Phase 1' },
};

export const BUSINESS_LOCATIONS = {
  baseState: 'Lagos',
  baseArea: 'Lekki Phase 1',
  basePoint: NEAR[0],
  serviceAreas: ['Lekki', 'Ikoyi', 'Victoria Island'],
  travelRadiusKm: 25,
};

export interface BusinessSetup {
  role?: 'sme' | 'agency';
  fullName?: string;
  name?: string;
  categorySlug?: string;
  startingPrice?: number;
  // The owner's verified phone; null leaves them without one.
  phone?: string | null;
}

// Uploads a photo to one of the business's services, the way the app does, and returns the photo.
export async function addServicePhoto(h: Harness, owner: SignedInUser, serviceId: string) {
  const ticket = await h.http
    .post(`/api/v1/businesses/me/services/${serviceId}/photos/upload`)
    .set(bearer(owner.accessToken))
    .send({ contentType: 'image/jpeg', size: JPEG.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
  return (
    await h.http
      .post(`/api/v1/businesses/me/services/${serviceId}/photos`)
      .set(bearer(owner.accessToken))
      .send({ key: ticket.body.data.key })
      .expect(201)
  ).body.data as { id: string; url: string };
}

// Adds a finished service (price, unit and three photos) under the category's first subcategory.
export async function addService(
  h: Harness,
  owner: SignedInUser,
  categorySlug = 'plumbing',
  overrides: Record<string, unknown> = {},
) {
  const trade = await category(h, categorySlug);
  const created = await h.http
    .post('/api/v1/businesses/me/services')
    .set(bearer(owner.accessToken))
    .send({
      categoryId: trade.id,
      serviceId: trade.services[0]!.id,
      description: 'Full service with our own tools and a final walkthrough with you.',
      included: ['Inspection', 'Repairs', 'Clean-up'],
      startingPrice: 20000,
      priceUnit: 'per_job',
      duration: '1 day',
      ...overrides,
    })
    .expect(201);
  const id = created.body.data.id as string;
  for (let i = 0; i < 3; i += 1) await addServicePhoto(h, owner, id);
  return id;
}

// Signs up a business owner and builds a live business page with one service, the way the setup steps do.
export async function liveBusiness(h: Harness, setup: BusinessSetup = {}) {
  await h.container.db.prisma.rateLimit.deleteMany();
  const owner = await signUpVerified(h, {
    role: setup.role ?? 'sme',
    fullName: setup.fullName ?? 'Bisi Adeyemi',
  });
  if (setup.phone !== null) await verifyPhone(h, owner, setup.phone ?? nextPhone());
  const trade = await category(h, setup.categorySlug ?? 'plumbing');
  await h.http
    .patch('/api/v1/businesses/me')
    .set(bearer(owner.accessToken))
    .send({
      ...BUSINESS_DETAILS,
      name: setup.name ?? BUSINESS_DETAILS.name,
      categoryId: trade.id,
      ...BUSINESS_LOCATIONS,
    })
    .expect(200);
  const serviceId = await addService(h, owner, setup.categorySlug ?? 'plumbing', {
    startingPrice: setup.startingPrice ?? 20000,
  });
  await h.http.post('/api/v1/businesses/me/publish').set(bearer(owner.accessToken)).expect(200);
  return { owner, serviceId, category: trade };
}
