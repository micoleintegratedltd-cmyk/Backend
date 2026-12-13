import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalog } from '../../../src/modules/catalog/index.js';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

interface CategoryView {
  id: string;
  slug: string;
  services: { id: string; name: string }[];
}

describe('artisan profile (P1, H1)', () => {
  let h: Harness;
  let artisan: SignedInUser;
  let auth: { Authorization: string };
  let carpentry: CategoryView;
  let plumbing: CategoryView;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    await seedCatalog(h.container.db.prisma);
    const categories: CategoryView[] = (await h.http.get('/api/v1/catalog/categories')).body.data;
    carpentry = categories.find((c) => c.slug === 'carpentry')!;
    plumbing = categories.find((c) => c.slug === 'plumbing')!;
    artisan = await signUpVerified(h, { role: 'artisan', fullName: 'Seun Badmus' });
    auth = bearer(artisan.accessToken);
  });
  afterAll(() => h.close());

  const patch = (body: object) => h.http.patch('/api/v1/artisans/me/profile').set(auth).send(body);

  it('starts empty and fills in as the form autosaves', async () => {
    const empty = await h.http.get('/api/v1/artisans/me/profile').set(auth).expect(200);
    expect(empty.body.data).toMatchObject({ fullName: 'Seun Badmus', status: 'draft', completeness: 0 });
    expect(empty.body.data.missingForSubmission).toContain('categoryId');

    await patch({
      bio: 'Carpenter with seven years of fitted wardrobes and kitchens.',
      yearsOfExperience: 7,
    }).expect(200);
    await patch({
      categoryId: carpentry.id,
      serviceIds: carpentry.services.slice(0, 2).map((s) => s.id),
    }).expect(200);
    await patch({ customServices: ['Bed frames', 'bed frames ', 'Shelving'], startingPrice: 15000 }).expect(
      200,
    );
    await patch({
      workingHours: [
        { day: 'sat', opens: '09:00', closes: '15:00' },
        { day: 'mon', opens: '08:00', closes: '18:00' },
      ],
    }).expect(200);
    const res = await patch({
      baseState: 'Lagos',
      baseArea: 'Ikeja',
      basePoint: { latitude: 6.601838, longitude: 3.351486 },
      serviceAreas: ['Ikeja', 'Maryland', 'Yaba'],
      travelRadiusKm: 10,
    }).expect(200);

    expect(res.body.data).toMatchObject({
      category: { id: carpentry.id, name: 'Carpentry' },
      services: carpentry.services.slice(0, 2).map((s) => ({ id: s.id, name: s.name })),
      customServices: ['Bed frames', 'Shelving'],
      workingHours: [
        { day: 'mon', opens: '08:00', closes: '18:00' },
        { day: 'sat', opens: '09:00', closes: '15:00' },
      ],
      serviceArea: { area: 'Ikeja', point: { latitude: 6.602, longitude: 3.351 }, travelRadiusKm: 10 },
      missingForSubmission: [],
      completeness: 89,
    });
  });

  it('keeps specialties inside the chosen trade', async () => {
    await patch({ categoryId: carpentry.id, serviceIds: [carpentry.services[0]!.id] }).expect(200);

    const wrong = await patch({ serviceIds: [plumbing.services[0]!.id] }).expect(422);
    expect(wrong.body.code).toBe('services_unavailable');

    const switched = await patch({ categoryId: plumbing.id }).expect(200);
    expect(switched.body.data).toMatchObject({ category: { name: 'Plumbing' }, services: [] });

    const orphan = await patch({ categoryId: null, serviceIds: [plumbing.services[0]!.id] }).expect(422);
    expect(orphan.body.code).toBe('category_required');
  });

  it('validates hours, travel and location', async () => {
    await patch({ workingHours: [{ day: 'mon', opens: '18:00', closes: '08:00' }] }).expect(422);
    await patch({ travelRadiusKm: 15 }).expect(422);
    const abroad = await patch({ basePoint: { latitude: 51.5, longitude: -0.1 } }).expect(422);
    expect(abroad.body.code).toBe('location_unsupported');

    await patch({ travelRadiusKm: 20 }).expect(200);
    const anywhere = await patch({ travelStateWide: true }).expect(200);
    expect(anywhere.body.data.serviceArea).toMatchObject({ travelRadiusKm: null, travelStateWide: true });
  });

  it('renames the account from the profile form', async () => {
    await patch({ fullName: 'Oluwaseun Badmus' }).expect(200);
    const me = await h.http.get('/api/v1/auth/me').set(auth).expect(200);
    expect(JSON.stringify(me.body.data)).toContain('Oluwaseun Badmus');
  });

  it('uploads a profile photo and manages the portfolio', async () => {
    const ticket = await h.http
      .post('/api/v1/artisans/me/profile/photo/upload')
      .set(auth)
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
    const withPhoto = await h.http
      .put('/api/v1/artisans/me/profile/photo')
      .set(auth)
      .send({ key: ticket.body.data.key })
      .expect(200);
    expect(withPhoto.body.data.photoUrl).toContain(ticket.body.data.key);
    await h.http.delete('/api/v1/artisans/me/profile/photo').set(auth).expect(204);
    const without = await h.http.get('/api/v1/artisans/me/profile').set(auth).expect(200);
    expect(without.body.data.photoUrl).toBeNull();

    const shot = await h.http
      .post('/api/v1/artisans/me/portfolio/upload')
      .set(auth)
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    expect(shot.body.data.key).toMatch(new RegExp(`^artisans/portfolio/${artisan.userId}/`));
    h.storage.put(shot.body.data.key, JPEG, 'image/jpeg');
    const added = await h.http
      .post('/api/v1/artisans/me/portfolio')
      .set(auth)
      .send({ key: shot.body.data.key, caption: 'Fitted wardrobe, Ikeja' })
      .expect(201);

    const list = await h.http.get('/api/v1/artisans/me/portfolio').set(auth).expect(200);
    expect(list.body.data).toMatchObject([{ caption: 'Fitted wardrobe, Ikeja' }]);

    await h.http.delete(`/api/v1/artisans/me/portfolio/${added.body.data.id}`).set(auth).expect(204);
    expect(h.storage.deleted).toContain(shot.body.data.key);
    await h.http.delete(`/api/v1/artisans/me/portfolio/${added.body.data.id}`).set(auth).expect(404);
  });

  it('announces listing changes for discovery', async () => {
    const seen: string[] = [];
    h.container.events.subscribe('artisans.listing_changed', ({ userId }) => {
      seen.push(userId);
    });
    await patch({ startingPrice: 20000 }).expect(200);
    expect(seen).toContain(artisan.userId);
  });

  it('is for artisan sessions only', async () => {
    const customer = await signUpVerified(h);
    await h.http.get('/api/v1/artisans/me/profile').set(bearer(customer.accessToken)).expect(403);
  });
});
