import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CATALOG_SEED, seedCatalog } from '../../../src/modules/catalog/index.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified } from '../../helpers/identity.js';

describe('catalog (O5, P1)', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    await seedCatalog(h.container.db.prisma);
  });
  afterAll(() => h.close());

  it('lists the twelve seeded categories in display order with their services', async () => {
    const res = await h.http.get('/api/v1/catalog/categories').expect(200);
    expect(res.headers['cache-control']).toContain('max-age=300');
    expect(res.body.data.map((c: { name: string }) => c.name)).toEqual(CATALOG_SEED.map((c) => c.name));
    const carpentry = res.body.data.find((c: { slug: string }) => c.slug === 'carpentry');
    expect(carpentry.services.map((s: { name: string }) => s.name)).toContain('Custom cabinetry');
  });

  it('reads one category by slug and 404s an unknown one', async () => {
    const res = await h.http.get('/api/v1/catalog/categories/ac-and-appliances').expect(200);
    expect(res.body.data.name).toBe('AC & appliances');
    await h.http.get('/api/v1/catalog/categories/knitting').expect(404);
  });

  it('seeding twice does not duplicate rows', async () => {
    await seedCatalog(h.container.db.prisma);
    expect(await h.container.db.prisma.category.count()).toBe(CATALOG_SEED.length);
  });

  it('keeps admin endpoints away from customers', async () => {
    const customer = await signUpVerified(h);
    await h.http.get('/api/v1/admin/catalog/categories').expect(401);
    const res = await h.http
      .get('/api/v1/admin/catalog/categories')
      .set(bearer(customer.accessToken))
      .expect(403);
    expect(res.body.code).toBe('role_required');
  });

  it('lets an admin add, rename and retire categories and services', async () => {
    const admin = await signInAdmin(h);
    const auth = bearer(admin.accessToken);

    const created = await h.http
      .post('/api/v1/admin/catalog/categories')
      .set(auth)
      .send({ name: 'Solar & power', description: 'Panels and batteries', sortOrder: 20 })
      .expect(201);
    expect(created.body.data.slug).toBe('solar-and-power');

    const duplicate = await h.http
      .post('/api/v1/admin/catalog/categories')
      .set(auth)
      .send({ name: 'Solar & Power' })
      .expect(409);
    expect(duplicate.body.code).toBe('category_exists');

    const service = await h.http
      .post(`/api/v1/admin/catalog/categories/${created.body.data.id}/services`)
      .set(auth)
      .send({ name: 'Panel installation' })
      .expect(201);
    await h.http
      .post(`/api/v1/admin/catalog/categories/${created.body.data.id}/services`)
      .set(auth)
      .send({ name: 'Panel Installation' })
      .expect(409);

    await h.http
      .patch(`/api/v1/admin/catalog/services/${service.body.data.id}`)
      .set(auth)
      .send({ active: false })
      .expect(200);
    const publicView = await h.http.get('/api/v1/catalog/categories/solar-and-power').expect(200);
    expect(publicView.body.data.services).toEqual([]);

    await h.http
      .patch(`/api/v1/admin/catalog/categories/${created.body.data.id}`)
      .set(auth)
      .send({ active: false })
      .expect(200);
    await h.http.get('/api/v1/catalog/categories/solar-and-power').expect(404);

    const adminList = await h.http.get('/api/v1/admin/catalog/categories').set(auth).expect(200);
    const retired = adminList.body.data.find((c: { slug: string }) => c.slug === 'solar-and-power');
    expect(retired).toMatchObject({
      active: false,
      services: [{ name: 'Panel installation', active: false }],
    });
  });

  it('rejects empty updates and unknown ids', async () => {
    const admin = await signInAdmin(h);
    const auth = bearer(admin.accessToken);
    await h.http
      .patch(`/api/v1/admin/catalog/categories/${crypto.randomUUID()}`)
      .set(auth)
      .send({})
      .expect(422);
    await h.http
      .patch(`/api/v1/admin/catalog/categories/${crypto.randomUUID()}`)
      .set(auth)
      .send({ active: false })
      .expect(404);
    await h.http
      .patch('/api/v1/admin/catalog/services/not-a-uuid')
      .set(auth)
      .send({ active: false })
      .expect(422);
  });

  it('validates an artisan trade selection through the public api', async () => {
    const api = h.container.catalog.api;
    const [plumbing, electrical] = await api.listCategories();
    const picked = plumbing!.services.slice(0, 2).map((s) => s.id);
    const selection = await api.resolveSelection(plumbing!.id, [...picked, picked[0]!]);
    expect(selection.services.map((s) => s.id)).toEqual(picked);
    await expect(api.resolveSelection(plumbing!.id, [electrical!.services[0]!.id])).rejects.toMatchObject({
      code: 'services_unavailable',
    });
  });
});
