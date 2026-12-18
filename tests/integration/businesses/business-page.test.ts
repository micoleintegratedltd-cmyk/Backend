import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { category } from '../../helpers/artisans.js';
import {
  addService,
  addServicePhoto,
  BUSINESS_DETAILS,
  BUSINESS_LOCATIONS,
  liveBusiness,
} from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, readyCustomer } from '../../helpers/marketplace.js';

describe('business page', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  const me = (user: SignedInUser) => h.http.get('/api/v1/businesses/me').set(bearer(user.accessToken));
  const search = (q: string) =>
    h.http
      .get('/api/v1/discovery/search')
      .query({ q, lat: NEAR[0]!.latitude, lng: NEAR[0]!.longitude })
      .expect(200);

  it('builds the page step by step and only publishes it once it is complete', async () => {
    const owner = await signUpVerified(h, { role: 'sme' });
    const auth = bearer(owner.accessToken);

    const fresh = (await me(owner).expect(200)).body.data;
    expect(fresh).toMatchObject({ type: 'sole', status: 'draft', completeness: 0 });
    expect(fresh.setup).toMatchObject({ details: 'next', services: 'todo', preview: 'locked' });

    const early = await h.http.post('/api/v1/businesses/me/publish').set(auth).expect(422);
    expect(early.body.code).toBe('page_incomplete');
    const missing = early.body.errors.map((e: { path: string }) => e.path);
    expect(missing).toEqual(expect.arrayContaining(['name', 'description', 'baseArea', 'services']));

    const trade = await category(h, 'plumbing');
    await h.http
      .patch('/api/v1/businesses/me')
      .set(auth)
      .send({ ...BUSINESS_DETAILS, categoryId: trade.id })
      .expect(200);

    const draftService = await h.http
      .post('/api/v1/businesses/me/services')
      .set(auth)
      .send({ categoryId: trade.id, serviceId: trade.services[0]!.id })
      .expect(201);
    expect(draftService.body.data).toMatchObject({
      title: trade.services[0]!.name,
      status: 'draft',
      missingForPublish: expect.arrayContaining(['startingPrice', 'photos']),
    });
    const notReady = await h.http
      .post(`/api/v1/businesses/me/services/${draftService.body.data.id}/publish`)
      .set(auth)
      .expect(422);
    expect(notReady.body.code).toBe('service_incomplete');

    await addService(h, owner, 'plumbing', { title: 'Leak repairs', startingPrice: 35000 });
    await h.http.patch('/api/v1/businesses/me').set(auth).send(BUSINESS_LOCATIONS).expect(200);

    const preview = (await h.http.get('/api/v1/businesses/me/preview').set(auth).expect(200)).body.data;
    expect(preview).toMatchObject({ name: BUSINESS_DETAILS.name, readyToPublish: true });
    expect(preview.services.map((s: { title: string }) => s.title)).toEqual(['Leak repairs']);

    const published = (await h.http.post('/api/v1/businesses/me/publish').set(auth).expect(200)).body.data;
    expect(published).toMatchObject({ status: 'live', counts: { liveServices: 1, services: 2 } });
    expect(published.checklist).toContainEqual({ step: 'verification', status: 'next' });
    // The unfinished draft stays a draft.
    const list = (await h.http.get('/api/v1/businesses/me/services').set(auth).expect(200)).body.data;
    expect(list.map((s: { status: string }) => s.status).sort()).toEqual(['draft', 'live']);
  });

  it('keeps contact details and the street address encrypted', async () => {
    const { owner } = await liveBusiness(h);
    const row = await h.container.db.prisma.business.findUniqueOrThrow({ where: { ownerId: owner.userId } });
    const stored = Buffer.concat([row.phoneCipher!, row.emailCipher!, row.addressCipher!]).toString('latin1');
    expect(stored).not.toContain(BUSINESS_DETAILS.contact.phone);
    expect(stored).not.toContain('Admiralty');
    expect((await me(owner).expect(200)).body.data.contact).toEqual(BUSINESS_DETAILS.contact);
  });

  it('shows a live business in search and on its public page, without contact details', async () => {
    const { owner } = await liveBusiness(h, { startingPrice: 25000 });
    await addService(h, owner, 'plumbing', { title: 'Bathroom fittings', startingPrice: 15000 }).then((id) =>
      h.http.post(`/api/v1/businesses/me/services/${id}/publish`).set(bearer(owner.accessToken)).expect(200),
    );

    const found = (await search('bathroom fittings')).body.data.results;
    expect(found[0]).toMatchObject({
      id: owner.userId,
      name: BUSINESS_DETAILS.name,
      providerType: 'sole_business',
      startingPrice: 15000,
    });

    const page = (await h.http.get(`/api/v1/discovery/providers/${owner.userId}`).expect(200)).body.data;
    expect(page.offerings).toHaveLength(2);
    expect(page.offerings[0]).toMatchObject({ startingPrice: 25000, priceUnit: 'per_job' });
    expect(page.offerings[0].photoUrls).toHaveLength(3);
    expect(page.yearsOfExperience).toBe(h.clock.now().getUTCFullYear() - 2019);
    expect(JSON.stringify(page)).not.toContain('Admiralty');
    expect(JSON.stringify(page)).not.toContain(BUSINESS_DETAILS.contact.phone);
  });

  it('lists agencies as agencies', async () => {
    const { owner } = await liveBusiness(h, { role: 'agency', name: 'BrightHands Agency' });
    expect((await me(owner).expect(200)).body.data.type).toBe('agency');
    const found = (await search('brighthands')).body.data.results;
    expect(found[0]).toMatchObject({ id: owner.userId, providerType: 'agency' });
  });

  it('will not let a live page or service lose what it needs to stay live', async () => {
    const { owner, serviceId } = await liveBusiness(h);
    const auth = bearer(owner.accessToken);

    const blank = await h.http
      .patch('/api/v1/businesses/me')
      .set(auth)
      .send({ description: null })
      .expect(422);
    expect(blank.body.code).toBe('page_incomplete');
    expect((await me(owner).expect(200)).body.data.description).toBe(BUSINESS_DETAILS.description);

    const unpriced = await h.http
      .patch(`/api/v1/businesses/me/services/${serviceId}`)
      .set(auth)
      .send({ startingPrice: null })
      .expect(422);
    expect(unpriced.body.code).toBe('service_incomplete');

    const service = (await h.http.get(`/api/v1/businesses/me/services/${serviceId}`).set(auth).expect(200))
      .body.data;
    const lastPhoto = await h.http
      .delete(`/api/v1/businesses/me/services/${serviceId}/photos/${service.photos[0].id}`)
      .set(auth)
      .expect(422);
    expect(lastPhoto.body.code).toBe('service_incomplete');

    // With a fourth photo one can go.
    await addServicePhoto(h, owner, serviceId);
    await h.http
      .delete(`/api/v1/businesses/me/services/${serviceId}/photos/${service.photos[0].id}`)
      .set(auth)
      .expect(204);
  });

  it('keeps each business to its own page and services', async () => {
    const { serviceId } = await liveBusiness(h);
    const other = await signUpVerified(h, { role: 'sme' });
    const otherAuth = bearer(other.accessToken);
    await h.http.get(`/api/v1/businesses/me/services/${serviceId}`).set(otherAuth).expect(404);
    await h.http
      .patch(`/api/v1/businesses/me/services/${serviceId}`)
      .set(otherAuth)
      .send({ title: 'Stolen service' })
      .expect(404);
    await h.http.delete(`/api/v1/businesses/me/services/${serviceId}`).set(otherAuth).expect(404);
    await h.http.post(`/api/v1/businesses/me/services/${serviceId}/publish`).set(otherAuth).expect(404);

    for (const role of ['customer', 'artisan', 'vendor']) {
      const user = await signUpVerified(h, { role });
      const res = await me(user).expect(403);
      expect(res.body.code).toBe('role_required');
    }
    await h.http.get('/api/v1/businesses/me').expect(401);
  });

  it('lets admin return a service for changes or reject it, with a signed record', async () => {
    const { owner, serviceId } = await liveBusiness(h);
    const admin = await signInAdmin(h);
    const adminAuth = bearer(admin.accessToken);

    const queue = (await h.http.get('/api/v1/admin/businesses/services').set(adminAuth).expect(200)).body
      .data;
    expect(queue[0]).toMatchObject({
      id: serviceId,
      business: { ownerId: owner.userId, ownerName: 'Bisi Adeyemi' },
    });
    await h.http.get('/api/v1/admin/businesses/services').set(bearer(owner.accessToken)).expect(403);
    await h.http
      .post(`/api/v1/admin/businesses/services/${serviceId}/return`)
      .set(bearer(owner.accessToken))
      .send({ note: 'Use photos of your own work.' })
      .expect(403);

    await h.http
      .post(`/api/v1/admin/businesses/services/${serviceId}/return`)
      .set(adminAuth)
      .send({ note: 'Use photos of your own work.' })
      .expect(200);
    // Its only service is off the page, so the business drops out of search.
    expect((await search('oceanclean')).body.data.results).toHaveLength(0);
    const notices = (await h.http.get('/api/v1/notifications').set(bearer(owner.accessToken)).expect(200))
      .body.data;
    expect(notices[0]).toMatchObject({ type: 'service_returned', data: { serviceId } });

    const fixed = await h.http
      .post(`/api/v1/businesses/me/services/${serviceId}/publish`)
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(fixed.body.data).toMatchObject({ status: 'live', reviewNote: null });
    expect((await search('oceanclean')).body.data.results).toHaveLength(1);

    await h.http
      .post(`/api/v1/admin/businesses/services/${serviceId}/reject`)
      .set(adminAuth)
      .send({ note: 'Fumigation needs a licence we could not confirm.' })
      .expect(200);
    const again = await h.http
      .post(`/api/v1/businesses/me/services/${serviceId}/publish`)
      .set(bearer(owner.accessToken))
      .expect(409);
    expect(again.body.code).toBe('service_rejected');

    const decisions = await h.container.db.prisma.adminDecision.findMany({
      where: { subjectId: serviceId },
      // The test clock stands still, so the time-ordered ids put them in order.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(decisions.map((d) => d.action)).toEqual([
      'businesses.service_returned',
      'businesses.service_rejected',
    ]);
  });

  it('counts page views and search appearances for the owner', async () => {
    const { owner } = await liveBusiness(h);
    const customer = await readyCustomer(h);

    await search('oceanclean');
    await search('oceanclean');
    await h.http
      .get(`/api/v1/discovery/providers/${owner.userId}`)
      .set(bearer(customer.accessToken))
      .expect(200);
    // The owner looking at their own page doesn't count.
    await h.http
      .get(`/api/v1/discovery/providers/${owner.userId}`)
      .set(bearer(owner.accessToken))
      .expect(200);

    const stats = (await h.http.get('/api/v1/discovery/me/stats').set(bearer(owner.accessToken)).expect(200))
      .body.data;
    expect(stats).toMatchObject({ views: 1, appearances: 2 });
    await h.http.get('/api/v1/discovery/me/stats').set(bearer(customer.accessToken)).expect(403);
  });
});
