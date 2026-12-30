import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG } from '../../doubles/in-memory-object-storage.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { category as seededCategory } from '../../helpers/artisans.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

describe('category pictures', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
  });
  afterAll(() => h.close());

  const upload = (user: SignedInUser, contentType = 'image/png', size = PNG.length) =>
    h.http
      .post('/api/v1/admin/catalog/categories/images/upload')
      .set(bearer(user.accessToken))
      .send({ contentType, size });
  const setImage = (id: string, key: string | null) =>
    h.http.put(`/api/v1/admin/catalog/categories/${id}/image`).set(bearer(admin.accessToken)).send({ key });
  const plumbing = async () =>
    (await h.http.get('/api/v1/catalog/categories/plumbing').expect(200)).body.data as {
      id: string;
      imageUrl: string | null;
    };

  it('lets admin add, replace and remove a picture that the public list links to', async () => {
    await seededCategory(h, 'plumbing');
    const category = await plumbing();
    expect(category.imageUrl).toBeNull();

    expect((await upload(admin, 'application/pdf')).status).toBe(422);
    expect((await upload(admin, 'image/png', 6 * 1024 * 1024)).status).toBe(422);
    const outsider = await signUpVerified(h);
    expect((await upload(outsider)).status).toBe(403);

    const first = (await upload(admin).expect(201)).body.data;
    // Setting a key before the file is in the bucket fails.
    expect((await setImage(category.id, first.key)).status).toBeGreaterThanOrEqual(400);
    h.storage.put(first.key, PNG, 'image/png');
    const set = (await setImage(category.id, first.key).expect(200)).body.data;
    expect(set.imageUrl).toContain(first.key);
    expect((await plumbing()).imageUrl).toContain(first.key);
    const listed = (await h.http.get('/api/v1/catalog/categories').expect(200)).body.data as {
      slug: string;
      imageUrl: string | null;
    }[];
    expect(listed.find((item) => item.slug === 'plumbing')!.imageUrl).toContain(first.key);

    // Replacing it deletes the old file.
    const second = (await upload(admin).expect(201)).body.data;
    h.storage.put(second.key, PNG, 'image/png');
    await setImage(category.id, second.key).expect(200);
    expect(await h.storage.head(first.key)).toBeNull();

    await setImage(category.id, null).expect(200);
    expect((await plumbing()).imageUrl).toBeNull();
    expect(await h.storage.head(second.key)).toBeNull();
  });
});
