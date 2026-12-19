import { JPEG } from '../doubles/in-memory-object-storage.js';
import type { Harness } from './harness.js';
import { bearer, signUpVerified, type SignedInUser } from './identity.js';
import { NEAR } from './marketplace.js';
import { applyForVerification } from './verification.js';

export const STORE_DETAILS = {
  name: 'Heritage Joinery Supplies Ltd',
  description:
    'Joinery hardware, timber and finishing supplies for carpenters, contractors and homeowners in Lagos.',
  categories: ['hardware-fittings', 'timber'],
  contact: {
    phone: '08021181180',
    email: 'sales@heritagejoinery.ng',
    address: '22 Admiralty Way, Lekki Phase 1',
  },
  baseState: 'Lagos',
  baseArea: 'Lekki Phase 1',
  basePoint: NEAR[0],
  pickupHours: [{ day: 'mon', opens: '08:00', closes: '18:00' }],
  offersPickup: true,
  deliveryAreas: ['Lekki', 'Ikoyi'],
  sameDayFeeKobo: 300_000,
  standardFeeKobo: 150_000,
};

// Signs up a vendor and puts their store live. Customers can't see it until it is verified.
export async function liveStore(h: Harness, overrides: Record<string, unknown> = {}) {
  await h.container.db.prisma.rateLimit.deleteMany();
  const vendor = await signUpVerified(h, { role: 'vendor', fullName: 'Kemi Adebayo' });
  await h.http
    .patch('/api/v1/vendors/me')
    .set(bearer(vendor.accessToken))
    .send({ ...STORE_DETAILS, ...overrides })
    .expect(200);
  await h.http.post('/api/v1/vendors/me/publish').set(bearer(vendor.accessToken)).expect(200);
  return vendor;
}

// A live store that admin has verified.
export async function verifiedStore(
  h: Harness,
  admin: SignedInUser,
  overrides: Record<string, unknown> = {},
) {
  const vendor = await liveStore(h, overrides);
  const caseId = await applyForVerification(h, vendor);
  await h.http
    .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
    .set(bearer(admin.accessToken))
    .send({ decision: 'approved' })
    .expect(200);
  return vendor;
}

// Uploads a photo and adds it to the product.
export async function addProductImage(h: Harness, vendor: SignedInUser, productId: string, status = 201) {
  const ticket = await h.http
    .post('/api/v1/vendors/me/products/images/upload')
    .set(bearer(vendor.accessToken))
    .send({ contentType: 'image/jpeg', size: JPEG.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
  return h.http
    .post(`/api/v1/vendors/me/products/${productId}/images`)
    .set(bearer(vendor.accessToken))
    .send({ key: ticket.body.data.key })
    .expect(status);
}

let skus = 0;

// A finished draft with a photo, ready to send for review.
export async function draftProduct(
  h: Harness,
  vendor: SignedInUser,
  overrides: Record<string, unknown> = {},
) {
  skus += 1;
  const res = await h.http
    .post('/api/v1/vendors/me/products')
    .set(bearer(vendor.accessToken))
    .send({
      name: 'Brushed brass mortise handle set',
      category: 'hardware-fittings',
      description: 'Heavy-sprung lever handle with 72 mm backset mortise lock and satin finish.',
      specifications: [{ label: 'Material', value: 'Solid brass' }],
      sku: `HJ-HD-${String(skus).padStart(3, '0')}`,
      priceKobo: 2_950_000,
      stock: 46,
      lowStockAt: 5,
      ...overrides,
    })
    .expect(201);
  const id = res.body.data.id as string;
  await addProductImage(h, vendor, id);
  return id;
}

// A product admin approved, on sale in a verified store.
export async function productOnSale(
  h: Harness,
  vendor: SignedInUser,
  admin: SignedInUser,
  overrides: Record<string, unknown> = {},
) {
  const id = await draftProduct(h, vendor, overrides);
  await h.http.post(`/api/v1/vendors/me/products/${id}/submit`).set(bearer(vendor.accessToken)).expect(200);
  await h.http.post(`/api/v1/admin/products/${id}/approve`).set(bearer(admin.accessToken)).expect(200);
  return id;
}
