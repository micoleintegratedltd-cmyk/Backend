import { JPEG } from '../doubles/in-memory-object-storage.js';
import { category } from './artisans.js';
import type { Harness } from './harness.js';
import { acceptRequiredTerms, bearer, signUpVerified, verifyPhone, type SignedInUser } from './identity.js';

export const LEKKI_HOME = {
  label: 'Home',
  state: 'Lagos',
  area: 'Lekki Phase 1',
  line: 'Plot 14, Admiralty Way',
  landmark: 'Gate code 2210',
  coordinates: { latitude: 6.4478, longitude: 3.4725 },
};

// Near points around Lekki, for artisans' bases.
export const NEAR = [
  { latitude: 6.4405, longitude: 3.4651 },
  { latitude: 6.4281, longitude: 3.4219 },
  { latitude: 6.4698, longitude: 3.5052 },
  { latitude: 6.4512, longitude: 3.4402 },
  { latitude: 6.4601, longitude: 3.4805 },
];

let phones = 0;
// A different valid Nigerian mobile number each time.
export const nextPhone = () => `0803${String(1_000_000 + (phones += 1)).slice(-7)}`;

// Signs up a customer who has accepted the terms, saved a Lekki address and verified their phone. It clears the per-IP rate limits, since these tests sign up far more accounts than one person would.
export async function readyCustomer(h: Harness, fullName = 'Amaka Eze'): Promise<SignedInUser> {
  await h.container.db.prisma.rateLimit.deleteMany();
  const customer = await signUpVerified(h, { fullName });
  await acceptRequiredTerms(h, customer);
  await h.http
    .post('/api/v1/customers/me/addresses')
    .set(bearer(customer.accessToken))
    .send(LEKKI_HOME)
    .expect(201);
  await verifyPhone(h, customer, nextPhone());
  return customer;
}

// Uploads a photo for a project, the way the app does.
export async function projectPhoto(h: Harness, customer: SignedInUser) {
  const ticket = await h.http
    .post('/api/v1/projects/attachments/upload')
    .set(bearer(customer.accessToken))
    .send({ contentType: 'image/jpeg', size: JPEG.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
  return ticket.body.data.key as string;
}

// Posts a plumbing project from the customer's default address.
export async function postProject(
  h: Harness,
  customer: SignedInUser,
  overrides: Record<string, unknown> = {},
) {
  const plumbing = await category(h, 'plumbing');
  return h.http
    .post('/api/v1/projects')
    .set(bearer(customer.accessToken))
    .send({
      categoryId: plumbing.id,
      title: 'Fix leaking kitchen sink',
      description: 'The pipe under my kitchen sink leaks whenever the tap runs.',
      preferredDate: '2026-12-19',
      timeSlot: 'morning',
      budget: 'from_20k_to_50k',
      siteAccess: 'Gated estate, call on arrival',
      ...overrides,
    });
}
