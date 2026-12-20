import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SHOP_CATEGORY_SEED, seedShopCategories } from '../../../src/modules/catalog/index.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { draftProduct, liveStore, productOnSale, verifiedStore } from '../../helpers/vendors.js';

describe('shop categories', () => {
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

  const asAdmin = (method: 'get' | 'post' | 'patch', path = '') =>
    h.http[method](`/api/v1/admin/catalog/shop-categories${path}`).set(bearer(admin.accessToken));
  const shopNames = async () =>
    ((await h.http.get('/api/v1/shop/categories').expect(200)).body.data as { name: string }[]).map(
      (c) => c.name,
    );
  const idOf = async (slug: string) =>
    ((await asAdmin('get').expect(200)).body.data as { id: string; slug: string }[]).find(
      (c) => c.slug === slug,
    )!.id;

  it('starts with the eight launch categories in order, and seeding again adds nothing', async () => {
    expect(await shopNames()).toEqual(SHOP_CATEGORY_SEED.map((c) => c.name));
    await seedShopCategories(h.container.db.prisma);
    expect(await h.container.db.prisma.shopCategory.count()).toBe(8);
  });

  it('lets admin add a category that vendors can then pick, and refuses a duplicate name', async () => {
    const added = await asAdmin('post').send({ name: 'Roofing & ceilings' }).expect(201);
    expect(added.body.data).toMatchObject({ slug: 'roofing-and-ceilings', sortOrder: 8, active: true });
    expect((await shopNames()).at(-1)).toBe('Roofing & ceilings');
    const dup = await asAdmin('post').send({ name: 'Roofing & Ceilings' }).expect(409);
    expect(dup.body.code).toBe('shop_category_exists');

    const vendor = await liveStore(h, { categories: ['roofing-and-ceilings', 'timber'] });
    const store = await h.http.get('/api/v1/vendors/me').set(bearer(vendor.accessToken)).expect(200);
    expect(store.body.data.categories).toEqual([
      { slug: 'roofing-and-ceilings', name: 'Roofing & ceilings' },
      { slug: 'timber', name: 'Timber' },
    ]);
  });

  it('renames and reorders a category; stores and products show the new name straight away', async () => {
    const vendor = await verifiedStore(h, admin);
    const productId = await productOnSale(h, vendor, admin, { category: 'timber' });
    await asAdmin('patch', `/${await idOf('timber')}`)
      .send({ name: 'Timber & wood', sortOrder: 100 })
      .expect(200);

    expect((await shopNames()).slice(-2)).toEqual(['Cleaning supplies', 'Timber & wood']);
    const product = await h.http.get(`/api/v1/shop/products/${productId}`).expect(200);
    expect(product.body.data.category).toEqual({ slug: 'timber', name: 'Timber & wood' });
    const store = await h.http.get(`/api/v1/shop/stores/${vendor.userId}`).expect(200);
    expect(store.body.data.categories).toContainEqual({ slug: 'timber', name: 'Timber & wood' });
  });

  it('retires a category: it leaves the shop and the choices, but what already uses it keeps its name', async () => {
    const vendor = await verifiedStore(h, admin);
    const productId = await productOnSale(h, vendor, admin, { category: 'tools' });
    await asAdmin('patch', `/${await idOf('tools')}`)
      .send({ active: false })
      .expect(200);

    expect(await shopNames()).not.toContain('Tools');
    const home = await h.http.get('/api/v1/shop/home').expect(200);
    expect(home.body.data.categories.map((c: { slug: string }) => c.slug)).not.toContain('tools');
    const product = await h.http.get(`/api/v1/shop/products/${productId}`).expect(200);
    expect(product.body.data.category).toEqual({ slug: 'tools', name: 'Tools' });
    expect((await asAdmin('get').expect(200)).body.data).toContainEqual(
      expect.objectContaining({ slug: 'tools', active: false }),
    );

    const auth = bearer(vendor.accessToken);
    const store = await h.http
      .patch('/api/v1/vendors/me')
      .set(auth)
      .send({ categories: ['tools'] })
      .expect(422);
    expect(store.body.code).toBe('shop_category_unavailable');
    const draft = await h.http
      .post('/api/v1/vendors/me/products')
      .set(auth)
      .send({ name: 'Claw hammer', category: 'tools' })
      .expect(422);
    expect(draft.body.code).toBe('shop_category_unavailable');
    await draftProduct(h, vendor, { category: 'timber' });

    await asAdmin('patch', `/${await idOf('tools')}`)
      .send({ active: true })
      .expect(200);
    expect(await shopNames()).toContain('Tools');
  });

  it('refuses a made-up category for stores and products', async () => {
    const vendor = await liveStore(h);
    const auth = bearer(vendor.accessToken);
    const store = await h.http
      .patch('/api/v1/vendors/me')
      .set(auth)
      .send({ categories: ['timber', 'jewellery'] })
      .expect(422);
    expect(store.body.errors).toEqual([
      { path: 'categories', message: 'jewellery is not an open shop category.' },
    ]);
    await h.http
      .post('/api/v1/vendors/me/products')
      .set(auth)
      .send({ name: 'Gold chain', category: 'jewellery' })
      .expect(422);
  });

  it('keeps the admin tools to admins', async () => {
    const customer = await signUpVerified(h);
    await h.http.get('/api/v1/admin/catalog/shop-categories').expect(401);
    await h.http
      .post('/api/v1/admin/catalog/shop-categories')
      .set(bearer(customer.accessToken))
      .send({ name: 'Jewellery' })
      .expect(403);
    await asAdmin('patch', '/0195f1d2-0000-7000-8000-000000000000').send({ active: false }).expect(404);
    await asAdmin('patch', `/${await idOf('timber')}`)
      .send({})
      .expect(422);
  });
});
