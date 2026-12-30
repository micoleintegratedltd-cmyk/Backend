import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, nextPhone } from '../../helpers/marketplace.js';

describe('featured providers on the landing page', () => {
  let h: Harness;
  let admin: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
  });
  afterAll(() => h.close());

  const artisan = async (fullName: string) =>
    (
      await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName, point: NEAR[0], phone: nextPhone() },
        admin,
      )
    ).artisan;
  const pick = (providerIds: string[]) =>
    h.http.put('/api/v1/admin/discovery/featured').set(bearer(admin.accessToken)).send({ providerIds });
  const names = (cards: { name: string }[]) => cards.map((card) => card.name);

  it("shows admin's picks to everyone, in admin's order", async () => {
    expect((await h.http.get('/api/v1/discovery/featured').expect(200)).body.data).toEqual([]);
    const tunde = await artisan('Tunde Bakare');
    const ada = await artisan('Ada Obi');

    // Only providers who show in search can be picked.
    const stranger = await signUpVerified(h);
    expect((await pick([tunde.userId, stranger.userId])).body.code).toBe('provider_not_listed');

    const picked = (await pick([ada.userId, tunde.userId, ada.userId]).expect(200)).body.data;
    expect(picked.map((card: { id: string }) => card.id)).toEqual([ada.userId, tunde.userId]);
    const shown = await h.http.get('/api/v1/discovery/featured').expect(200);
    expect(shown.headers['cache-control']).toContain('max-age=300');
    expect(names(shown.body.data)).toHaveLength(2);
    expect(shown.body.data[0]).toMatchObject({ id: ada.userId, verified: true });

    // A new order replaces the old one, and an empty list clears it.
    await pick([tunde.userId]).expect(200);
    expect((await h.http.get('/api/v1/discovery/featured').expect(200)).body.data).toHaveLength(1);
    await pick([]).expect(200);
    expect((await h.http.get('/api/v1/discovery/featured').expect(200)).body.data).toEqual([]);

    expect(
      (
        await h.http
          .put('/api/v1/admin/discovery/featured')
          .set(bearer(tunde.accessToken))
          .send({ providerIds: [] })
      ).status,
    ).toBe(403);
  });
});
