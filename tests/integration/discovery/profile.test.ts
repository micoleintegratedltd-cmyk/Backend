import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { completeArtisanApplication, verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

const LEKKI = { latitude: 6.4478, longitude: 3.4725 };
const MONDAY_10AM_LAGOS = new Date('2026-12-07T09:00:00Z');

describe('provider profile, compare and saved providers (PV1–PV4)', () => {
  let h: Harness;
  let customer: SignedInUser;
  let chidi: string;
  let flowright: string;
  let badmus: string;
  let badmusAuth: ReturnType<typeof bearer>;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    h.clock.set(MONDAY_10AM_LAGOS);
    const admin = await signInAdmin(h);

    const first = await verifiedArtisan(
      h,
      {
        categorySlug: 'plumbing',
        fullName: 'Chidi Okeke',
        point: { latitude: 6.4405, longitude: 3.4651 },
        phone: '08031000001',
      },
      admin,
    );
    chidi = first.artisan.userId;
    const shot = await h.http
      .post('/api/v1/artisans/me/portfolio/upload')
      .set(first.auth)
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(shot.body.data.key, JPEG, 'image/jpeg');
    await h.http
      .post('/api/v1/artisans/me/portfolio')
      .set(first.auth)
      .send({ key: shot.body.data.key, caption: 'Bathroom leak' })
      .expect(201);

    flowright = (
      await completeArtisanApplication(h, {
        categorySlug: 'plumbing',
        fullName: 'FlowRight Plumbing',
        point: LEKKI,
        startingPrice: 20000,
        phone: '08031000002',
      })
    ).artisan.userId;
    const third = await verifiedArtisan(
      h,
      { fullName: 'Badmus Woodworks', point: LEKKI, phone: '08031000003' },
      admin,
    );
    badmus = third.artisan.userId;
    badmusAuth = third.auth;

    customer = await signUpVerified(h);
    await h.http
      .post('/api/v1/customers/me/addresses')
      .set(bearer(customer.accessToken))
      .send({ state: 'Lagos', area: 'Lekki Phase 1', line: '12 Admiralty Way', coordinates: LEKKI })
      .expect(201);
  }, 120_000);
  afterAll(() => h.close());

  const auth = () => bearer(customer.accessToken);

  it('shows the public profile with contact details held back until booking', async () => {
    const res = await h.http.get(`/api/v1/discovery/providers/${chidi}`).set(auth()).expect(200);
    expect(res.body.data).toMatchObject({
      id: chidi,
      name: 'Chidi Okeke',
      trade: 'Plumbing',
      providerType: 'individual_artisan',
      yearsOfExperience: 7,
      services: expect.arrayContaining(['Leak repair']),
      portfolio: [{ caption: 'Bathroom leak' }],
      trust: { verified: true, idVerified: true, completedJobs: 0 },
      availability: {
        serviceAreas: ['Ikeja', 'Maryland', 'Yaba'],
        workingHours: [{ day: 'mon', opens: '08:00', closes: '18:00' }],
        nextAvailable: { openNow: true },
      },
      contact: { phone: null, shownAfterBooking: true },
      saved: false,
    });
    expect(res.body.data.distanceKm).toBeLessThan(2);
    const body = JSON.stringify(res.body.data);
    expect(body).not.toContain('08031000001');
    expect(body).not.toContain('+2348031000001');
    expect(body).not.toContain('Aromire');

    await h.http.get(`/api/v1/discovery/providers/${crypto.randomUUID()}`).expect(404);
    const anonymous = await h.http.get(`/api/v1/discovery/providers/${chidi}`).expect(200);
    expect(anonymous.body.data.distanceKm).toBeNull();
  });

  it('compares two or three providers side by side', async () => {
    const res = await h.http
      .get('/api/v1/discovery/compare')
      .query({ ids: `${chidi},${flowright}` })
      .set(auth())
      .expect(200);
    expect(res.body.data).toMatchObject([
      { name: 'Chidi Okeke', verified: true, startingPrice: 15000, payment: 'escrow' },
      { name: 'FlowRight Plumbing', verified: false, startingPrice: 20000 },
    ]);
    expect(res.body.data[0].nextAvailable.openNow).toBe(true);

    await h.http.get('/api/v1/discovery/compare').query({ ids: chidi }).expect(422);
    await h.http
      .get('/api/v1/discovery/compare')
      .query({ ids: `${chidi},${crypto.randomUUID()}` })
      .expect(404);
  });

  it('saves providers and groups them by category', async () => {
    for (const id of [chidi, flowright, badmus, chidi]) {
      await h.http.put(`/api/v1/discovery/saved/${id}`).set(auth()).expect(204);
    }
    const all = await h.http.get('/api/v1/discovery/saved').set(auth()).expect(200);
    expect(all.body.data.total).toBe(3);
    expect(all.body.data.categories).toEqual(
      expect.arrayContaining([
        { slug: 'plumbing', name: 'Plumbing', count: 2 },
        { slug: 'carpentry', name: 'Carpentry', count: 1 },
      ]),
    );

    const plumbing = await h.http
      .get('/api/v1/discovery/saved')
      .query({ category: 'plumbing' })
      .set(auth())
      .expect(200);
    expect(plumbing.body.data.providers.map((p: { name: string }) => p.name).sort()).toEqual([
      'Chidi Okeke',
      'FlowRight Plumbing',
    ]);

    const profile = await h.http.get(`/api/v1/discovery/providers/${chidi}`).set(auth()).expect(200);
    expect(profile.body.data.saved).toBe(true);

    await h.http.delete(`/api/v1/discovery/saved/${chidi}`).set(auth()).expect(204);
    const after = await h.http.get('/api/v1/discovery/saved').set(auth()).expect(200);
    expect(after.body.data.total).toBe(2);

    await h.http.put(`/api/v1/discovery/saved/${crypto.randomUUID()}`).set(auth()).expect(404);
    await h.http.get('/api/v1/discovery/saved').expect(401);
  });

  it('refreshes the listing when the artisan edits their profile', async () => {
    await h.http
      .patch('/api/v1/artisans/me/profile')
      .set(badmusAuth)
      .send({ startingPrice: 40000 })
      .expect(200);
    const res = await h.http.get(`/api/v1/discovery/providers/${badmus}`).expect(200);
    expect(res.body.data.startingPrice).toBe(40000);
  });
});
