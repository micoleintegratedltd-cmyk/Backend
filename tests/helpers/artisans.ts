import { seedCatalog } from '../../src/modules/catalog/index.js';
import { FakeKycProvider } from '../doubles/fake-kyc-provider.js';
import { JPEG, PDF } from '../doubles/in-memory-object-storage.js';
import type { Harness } from './harness.js';
import { bearer, signInAdmin, signUpVerified, verifyPhone, type SignedInUser } from './identity.js';

export const SELFIE = JPEG.toString('base64');
export const KYC_BODY = {
  nin: '49281234354',
  selfieImage: SELFIE,
  livenessImages: Array.from({ length: 6 }, () => SELFIE),
};

export interface ArtisanSetup {
  categorySlug?: string;
  point?: { latitude: number; longitude: number };
  startingPrice?: number;
  phone?: string;
  fullName?: string;
  travelRadiusKm?: number | null;
  travelStateWide?: boolean;
  workingHours?: { day: string; opens: string; closes: string }[];
  // Leave out the Smile ID check, for when it is switched off.
  skipKyc?: boolean;
}

// Makes sure the catalog is seeded and returns the category with this slug.
export async function category(h: Harness, slug: string) {
  if ((await h.container.db.prisma.category.count()) === 0) await seedCatalog(h.container.db.prisma);
  const categories = (await h.http.get('/api/v1/catalog/categories').expect(200)).body.data as {
    id: string;
    slug: string;
    services: { id: string; name: string }[];
  }[];
  return categories.find((c) => c.slug === slug)!;
}

// Uploads a file the same way the app does (signed URL) and attaches it as a document. Returns the attach
// response.
export async function uploadDocument(h: Harness, user: SignedInUser, kind: string, body = PDF) {
  const contentType = body === PDF ? 'application/pdf' : 'image/jpeg';
  const ticket = await h.http
    .post('/api/v1/artisans/me/documents/upload')
    .set(bearer(user.accessToken))
    .send({ contentType, size: body.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, body, contentType);
  return h.http
    .post('/api/v1/artisans/me/documents')
    .set(bearer(user.accessToken))
    .send({ kind, key: ticket.body.data.key, fileName: `${kind}.pdf` });
}

// Uploads and attaches a document, and fails the test if it isn't accepted.
export async function attachDocument(h: Harness, user: SignedInUser, kind: string, body = PDF) {
  const res = await uploadDocument(h, user, kind, body);
  if (res.status !== 201) throw new Error(`attach ${kind} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res;
}

// Signs up an artisan and fills in the profile, personal details and documents, ending with a passed Smile ID
// check unless `skipKyc` is set. It doesn't submit.
export async function completeArtisanApplication(h: Harness, setup: ArtisanSetup = {}) {
  const trade = await category(h, setup.categorySlug ?? 'carpentry');
  const artisan = await signUpVerified(h, { role: 'artisan', fullName: setup.fullName ?? 'Seun Badmus' });
  const auth = bearer(artisan.accessToken);

  await h.http
    .patch('/api/v1/artisans/me/profile')
    .set(auth)
    .send({
      bio: 'Carpenter with seven years of fitted wardrobes, kitchens and doors.',
      yearsOfExperience: 7,
      categoryId: trade.id,
      serviceIds: trade.services.slice(0, 2).map((s) => s.id),
      startingPrice: setup.startingPrice ?? 15000,
      workingHours: setup.workingHours ?? [{ day: 'mon', opens: '08:00', closes: '18:00' }],
      baseState: 'Lagos',
      baseArea: 'Ikeja',
      basePoint: setup.point ?? { latitude: 6.6018, longitude: 3.3515 },
      serviceAreas: ['Ikeja', 'Maryland', 'Yaba'],
      ...(setup.travelStateWide ? { travelStateWide: true } : { travelRadiusKm: setup.travelRadiusKm ?? 20 }),
    })
    .expect(200);

  await verifyPhone(h, artisan, setup.phone ?? '08034567890');
  await h.http
    .patch('/api/v1/artisans/me/verification')
    .set(auth)
    .send({
      firstName: 'Seun',
      lastName: 'Badmus',
      dateOfBirth: '1989-06-14',
      idType: 'nin_slip',
      workshop: { state: 'Lagos', area: 'Ikeja', line: 'Plot 14, Aromire St' },
    })
    .expect(200);

  await attachDocument(h, artisan, 'id_front');
  await attachDocument(h, artisan, 'certificate', JPEG);

  if (setup.skipKyc) return { artisan, auth, trade };
  const check = await h.http.post('/api/v1/artisans/me/kyc').set(auth).send(KYC_BODY).expect(202);
  const jobId = `job-${h.kyc.submitted.length}`;
  h.kyc.finish(jobId, 'clear');
  const timestamp = h.clock.now().toISOString();
  await h.http
    .post('/api/v1/webhooks/smile-id')
    .set('Response-Signature', FakeKycProvider.sign(timestamp))
    .set('Response-Timestamp', timestamp)
    .send({ status: 'clear', partner_params: { check_id: check.body.data.id } })
    .expect(200);

  return { artisan, auth, trade };
}

// Fills in, submits and approves an artisan application. Pass `reviewer` to reuse an admin you already have.
export async function verifiedArtisan(h: Harness, setup: ArtisanSetup = {}, reviewer?: SignedInUser) {
  const result = await completeArtisanApplication(h, setup);
  await h.http
    .post('/api/v1/artisans/me/application/submit')
    .set(result.auth)
    .send({ confirm: true })
    .expect(200);
  const admin = reviewer ?? (await signInAdmin(h));
  await h.http
    .post(`/api/v1/admin/artisans/${result.artisan.userId}/review`)
    .set(bearer(admin.accessToken))
    .send({ decision: 'approved' })
    .expect(201);
  return result;
}
