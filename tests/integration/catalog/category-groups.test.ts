import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalog } from '../../../src/modules/catalog/index.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';

interface CategoryRow {
  id: string;
  slug: string;
  group: { id: string; name: string; active?: boolean } | null;
}

describe('category groups', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    await seedCatalog(h.container.db.prisma);
    admin = await signInAdmin(h);
  });
  afterAll(() => h.close());

  const asAdmin = (method: 'get' | 'post' | 'patch', path: string) =>
    h.http[method](`/api/v1/admin/catalog${path}`).set(bearer(admin.accessToken));
  const publicCategory = async (slug: string) =>
    ((await h.http.get('/api/v1/catalog/categories').expect(200)).body.data as CategoryRow[]).find(
      (category) => category.slug === slug,
    )!;
  const adminCategory = async (slug: string) =>
    ((await asAdmin('get', '/categories').expect(200)).body.data as CategoryRow[]).find(
      (category) => category.slug === slug,
    )!;

  it('lets admin add groups in order and refuses a duplicate name', async () => {
    const repairs = await asAdmin('post', '/category-groups').send({ name: 'Home repairs' }).expect(201);
    expect(repairs.body.data).toMatchObject({ slug: 'home-repairs', sortOrder: 0, active: true });
    await asAdmin('post', '/category-groups').send({ name: 'Cleaning & care' }).expect(201);
    expect((await asAdmin('post', '/category-groups').send({ name: 'Home Repairs' })).body.code).toBe(
      'category_group_exists',
    );
    await asAdmin('patch', `/category-groups/${repairs.body.data.id}`).send({}).expect(422);

    const open = await h.http.get('/api/v1/catalog/category-groups').expect(200);
    expect(open.body.data.map((group: { name: string }) => group.name)).toEqual([
      'Home repairs',
      'Cleaning & care',
    ]);
  });

  it('puts categories in a group, shows it publicly, and hides a retired group', async () => {
    const group = (await asAdmin('post', '/category-groups').send({ name: 'Home repairs' }).expect(201)).body
      .data;
    const plumbing = await adminCategory('plumbing');
    const moved = await asAdmin('patch', `/categories/${plumbing.id}`)
      .send({ groupId: group.id })
      .expect(200);
    expect(moved.body.data.group).toEqual({
      id: group.id,
      slug: 'home-repairs',
      name: 'Home repairs',
      sortOrder: 0,
      active: true,
    });
    expect((await publicCategory('plumbing')).group).toEqual({
      id: group.id,
      slug: 'home-repairs',
      name: 'Home repairs',
    });
    expect(
      (await h.http.get('/api/v1/catalog/categories/plumbing').expect(200)).body.data.group,
    ).toMatchObject({
      name: 'Home repairs',
    });

    await asAdmin('patch', `/category-groups/${group.id}`).send({ active: false }).expect(200);
    expect((await publicCategory('plumbing')).group).toBeNull();
    expect((await h.http.get('/api/v1/catalog/category-groups').expect(200)).body.data).toEqual([]);
    expect((await adminCategory('plumbing')).group).toMatchObject({ id: group.id, active: false });

    // A retired group can't take new categories.
    const refused = await asAdmin('patch', `/categories/${plumbing.id}`).send({ groupId: group.id });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('category_group_unavailable');

    await asAdmin('patch', `/categories/${plumbing.id}`).send({ groupId: null }).expect(200);
    expect((await adminCategory('plumbing')).group).toBeNull();
  });

  it('creates a category with its group and its licence and field check flags', async () => {
    const group = (await asAdmin('post', '/category-groups').send({ name: 'Outdoor' }).expect(201)).body.data;
    const created = await asAdmin('post', '/categories')
      .send({ name: 'Borehole drilling', groupId: group.id, licenceRequired: true, fieldCheckRequired: true })
      .expect(201);
    expect(created.body.data).toMatchObject({
      slug: 'borehole-drilling',
      group: { id: group.id, name: 'Outdoor' },
      licenceRequired: true,
      fieldCheckRequired: true,
    });

    const unknown = await asAdmin('post', '/categories').send({
      name: 'Solar fitting',
      groupId: '00000000-0000-4000-8000-000000000000',
    });
    expect(unknown.body.code).toBe('category_group_unavailable');
  });
});
