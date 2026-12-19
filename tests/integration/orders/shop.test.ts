import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { NEAR } from '../../helpers/marketplace.js';
import { draftProduct, liveStore, productOnSale, verifiedStore } from '../../helpers/vendors.js';

const KANO = { latitude: 12.0022, longitude: 8.592 };

describe('shop browsing', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
  });
  afterAll(() => h.close());

  it('finds products by words, category and price, and stores nearby', async () => {
    const near = await verifiedStore(h, admin);
    const far = await verifiedStore(h, admin, {
      name: 'Kano Timber Yard',
      basePoint: KANO,
      baseState: 'Kano',
      baseArea: 'Nassarawa',
    });
    const handle = await productOnSale(h, near, admin, {
      name: 'Brass mortise handle',
      priceKobo: 2_950_000,
    });
    await productOnSale(h, near, admin, {
      name: 'Teak planks 12ft',
      category: 'timber',
      priceKobo: 1_800_000,
    });
    const farPlanks = await productOnSale(h, far, admin, {
      name: 'Iroko planks',
      category: 'timber',
      priceKobo: 2_200_000,
    });
    // Not on sale: a draft, and a product from an unverified store.
    await draftProduct(h, near, { name: 'Brass hinge draft' });
    const unverified = await liveStore(h);
    await draftProduct(h, unverified, { name: 'Brass knocker' });

    const brass = (await h.http.get('/api/v1/shop/products').query({ q: 'brass' }).expect(200)).body.data;
    expect(brass.map((p: { id: string }) => p.id)).toEqual([handle]);

    const timber = (
      await h.http.get('/api/v1/shop/products').query({ category: 'timber', minKobo: 2_000_000 }).expect(200)
    ).body.data;
    expect(timber.map((p: { id: string }) => p.id)).toEqual([farPlanks]);

    const stores = (
      await h.http
        .get('/api/v1/shop/stores')
        .query({ lat: NEAR[0]!.latitude, lng: NEAR[0]!.longitude })
        .expect(200)
    ).body.data;
    expect(stores.map((s: { id: string }) => s.id)).toEqual([near.userId]);
    expect(stores[0].distanceKm).toBeLessThan(1);

    const home = (
      await h.http
        .get('/api/v1/shop/home')
        .query({ lat: NEAR[0]!.latitude, lng: NEAR[0]!.longitude })
        .expect(200)
    ).body.data;
    expect(home.categories.length).toBe(8);
    expect(home.latest).toHaveLength(3);
    expect(home.nearbyStores.map((s: { id: string }) => s.id)).toEqual([near.userId]);
    expect((await h.http.get('/api/v1/shop/categories').expect(200)).body.data[0]).toEqual({
      slug: 'hardware-fittings',
      name: 'Hardware & fittings',
    });
  });
});
