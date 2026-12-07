import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { completeArtisanApplication, verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

const LEKKI = { latitude: 6.4478, longitude: 3.4725 };
const VI = { latitude: 6.4281, longitude: 3.4219 };
const IKEJA = { latitude: 6.6018, longitude: 3.3515 };
const AJAH = { latitude: 6.4698, longitude: 3.5852 };
const NEAR_LEKKI = { latitude: 6.4405, longitude: 3.4651 };
const MONDAY_10AM_LAGOS = new Date('2026-12-07T09:00:00Z');

describe('provider search (S1, S3, S4)', () => {
  let h: Harness;
  let customer: SignedInUser;
  let admin: SignedInUser;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    h.clock.set(MONDAY_10AM_LAGOS);
    admin = await signInAdmin(h);

    const plumbing = { categorySlug: 'plumbing' };
    ids.vi = (
      await verifiedArtisan(
        h,
        { ...plumbing, fullName: 'Chidi Okeke', point: VI, phone: '08030000001' },
        admin,
      )
    ).artisan.userId;
    ids.lekki = (
      await verifiedArtisan(
        h,
        {
          ...plumbing,
          fullName: 'FlowRight Plumbing',
          point: NEAR_LEKKI,
          startingPrice: 50000,
          phone: '08030000002',
        },
        admin,
      )
    ).artisan.userId;
    ids.nearby = (
      await completeArtisanApplication(h, {
        ...plumbing,
        fullName: 'Tunde Works',
        point: LEKKI,
        travelRadiusKm: 5,
        phone: '08030000003',
      })
    ).artisan.userId;
    ids.ajah = (
      await completeArtisanApplication(h, {
        ...plumbing,
        fullName: 'AquaFix Services',
        point: AJAH,
        travelStateWide: true,
        phone: '08030000004',
      })
    ).artisan.userId;
    ids.ikeja = (
      await verifiedArtisan(
        h,
        {
          ...plumbing,
          fullName: 'Ikeja Pipes',
          point: IKEJA,
          travelRadiusKm: 10,
          phone: '08030000005',
        },
        admin,
      )
    ).artisan.userId;
    ids.carpenter = (
      await verifiedArtisan(
        h,
        {
          fullName: 'Badmus Woodworks',
          point: LEKKI,
          phone: '08030000006',
          workingHours: [{ day: 'sat', opens: '09:00', closes: '15:00' }],
        },
        admin,
      )
    ).artisan.userId;

    customer = await signUpVerified(h);
    await h.http
      .post('/api/v1/customers/me/addresses')
      .set(bearer(customer.accessToken))
      .send({ state: 'Lagos', area: 'Lekki Phase 1', line: '12 Admiralty Way', coordinates: LEKKI })
      .expect(201);
  }, 120_000);
  beforeEach(() => h.clock.set(MONDAY_10AM_LAGOS));
  afterAll(() => h.close());

  const search = (query: Record<string, string | number | boolean>, token = customer.accessToken) =>
    h.http.get('/api/v1/discovery/search').query(query).set(bearer(token)).expect(200);
  const names = (res: { body: { data: { results: { name: string }[] } } }) =>
    res.body.data.results.map((r) => r.name);

  it('returns the top 4 near the customer: verified first, then rating, then distance', async () => {
    const res = await search({ category: 'plumbing' });
    expect(res.body.data.origin).toEqual({ area: 'Lekki Phase 1', state: 'Lagos', located: true });
    expect(names(res)).toEqual(['FlowRight Plumbing', 'Chidi Okeke', 'Tunde Works', 'AquaFix Services']);
    expect(res.body.data.results[0]).toMatchObject({
      verified: true,
      trade: 'Plumbing',
      startingPrice: 50000,
      rating: 0,
    });
    expect(res.body.data.results[0].distanceKm).toBeGreaterThan(0.5);
    expect(res.body.data.results[0].distanceKm).toBeLessThan(2);

    await h.container.db.prisma
      .$executeRaw`UPDATE discovery.provider_listings SET rating = 4.9 WHERE provider_id = ${ids.vi}::uuid`;
    const rated = await search({ category: 'plumbing' });
    expect(names(rated).slice(0, 2)).toEqual(['Chidi Okeke', 'FlowRight Plumbing']);
    await h.container.db.prisma.$executeRaw`UPDATE discovery.provider_listings SET rating = 0`;
  });

  it("leaves out providers whose travel radius doesn't reach the customer", async () => {
    const res = await search({ category: 'plumbing', limit: 20 });
    expect(names(res)).not.toContain('Ikeja Pipes');
    const fromIkeja = await search({
      category: 'plumbing',
      lat: IKEJA.latitude,
      lng: IKEJA.longitude,
      limit: 20,
    });
    expect(names(fromIkeja)).toContain('Ikeja Pipes');
  });

  it('matches free text against trade, specialties and names', async () => {
    expect(names(await search({ q: 'plumber', limit: 20 }))).toHaveLength(4);
    expect(names(await search({ q: 'woodworks' }))).toEqual(['Badmus Woodworks']);
    expect(names(await search({ q: 'knitting' }))).toEqual([]);
    expect(names(await search({ q: '100%_' }))).toEqual([]);
  });

  it('applies the S4 filters', async () => {
    expect(names(await search({ category: 'plumbing', verifiedOnly: true }))).toEqual([
      'FlowRight Plumbing',
      'Chidi Okeke',
    ]);
    expect(names(await search({ category: 'plumbing', maxPrice: 20000 }))).not.toContain(
      'FlowRight Plumbing',
    );
    expect(names(await search({ category: 'plumbing', distanceKm: 3 }))).toEqual([
      'FlowRight Plumbing',
      'Tunde Works',
    ]);
    expect(names(await search({ category: 'plumbing', providerType: 'agency' }))).toEqual([]);
    expect(names(await search({ category: 'plumbing', minRating: 4.5 }))).toEqual([]);
  });

  it('filters by when providers work, in Lagos time', async () => {
    expect(names(await search({ q: 'woodworks', availability: 'today' }))).toEqual([]);
    expect(names(await search({ q: 'woodworks', availability: 'this_weekend' }))).toEqual([
      'Badmus Woodworks',
    ]);
    expect(await search({ category: 'plumbing', availability: 'emergency' }).then(names)).toHaveLength(4);

    h.clock.set(new Date('2026-12-07T19:30:00Z'));
    const lateNight = await h.http
      .get('/api/v1/discovery/search')
      .query({ category: 'plumbing', availability: 'emergency', lat: LEKKI.latitude, lng: LEKKI.longitude })
      .expect(200);
    expect(names(lateNight)).toEqual([]);
  });

  it('works without signing in when a point is given, and without any location at all', async () => {
    const anonymous = await h.http
      .get('/api/v1/discovery/search')
      .query({ category: 'plumbing', lat: LEKKI.latitude, lng: LEKKI.longitude })
      .expect(200);
    expect(names(anonymous)[0]).toBe('FlowRight Plumbing');

    const nowhere = await h.http
      .get('/api/v1/discovery/search')
      .query({ category: 'plumbing', limit: 20 })
      .expect(200);
    expect(nowhere.body.data.origin.located).toBe(false);
    expect(nowhere.body.data.results.every((r: { distanceKm: null }) => r.distanceKm === null)).toBe(true);
    expect(names(nowhere)).toContain('Ikeja Pipes');

    await h.http.get('/api/v1/discovery/search').query({ lat: 6.4 }).expect(422);
  });

  it('keeps recent searches for customers, newest first without repeats', async () => {
    await h.http.delete('/api/v1/discovery/recent-searches').set(bearer(customer.accessToken)).expect(204);
    await search({ category: 'plumbing' });
    await search({ q: 'inverter repair' });
    await search({ category: 'plumbing' });
    const recent = await h.http
      .get('/api/v1/discovery/recent-searches')
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(recent.body.data).toMatchObject([
      { category: 'plumbing', categoryName: 'Plumbing', area: 'Lekki Phase 1' },
      { query: 'inverter repair' },
    ]);
  });

  it('drops a provider from search when their application is rejected and re-lists them on rebuild', async () => {
    const before = await search({ q: 'woodworks' });
    expect(names(before)).toEqual(['Badmus Woodworks']);

    await h.container.db.prisma.artisanProfile.update({
      where: { userId: ids.carpenter },
      data: { status: 'rejected' },
    });
    const rebuilt = await h.http
      .post('/api/v1/admin/discovery/rebuild')
      .set(bearer(admin.accessToken))
      .expect(200);
    expect(rebuilt.body.data.removed).toBe(1);
    expect(names(await search({ q: 'woodworks' }))).toEqual([]);

    await h.container.db.prisma.artisanProfile.update({
      where: { userId: ids.carpenter },
      data: { status: 'approved' },
    });
    await h.container.discovery.api.rebuild();
    expect(names(await search({ q: 'woodworks' }))).toEqual(['Badmus Woodworks']);
  });
});
