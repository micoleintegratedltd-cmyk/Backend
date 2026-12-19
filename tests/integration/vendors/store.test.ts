import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { applyForVerification } from '../../helpers/verification.js';
import { STORE_DETAILS, liveStore } from '../../helpers/vendors.js';

describe('vendor store', () => {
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

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const storePage = (vendor: SignedInUser) => h.http.get(`/api/v1/shop/stores/${vendor.userId}`);

  it('sets up a store that customers only see once AskMico verifies it', async () => {
    const vendor = await signUpVerified(h, { role: 'vendor', fullName: 'Kemi Adebayo' });
    const fresh = (await h.http.get('/api/v1/vendors/me').set(as(vendor)).expect(200)).body.data;
    expect(fresh).toMatchObject({ status: 'draft', visibleToCustomers: false });
    expect(fresh.missingForPublish).toEqual(expect.arrayContaining(['name', 'contact.phone', 'basePoint']));
    expect((await h.http.post('/api/v1/vendors/me/publish').set(as(vendor)).expect(422)).body.code).toBe(
      'store_incomplete',
    );

    // A store that neither delivers nor offers pickup can't go live.
    await h.http
      .patch('/api/v1/vendors/me')
      .set(as(vendor))
      .send({ ...STORE_DETAILS, offersPickup: false, deliveryAreas: [] })
      .expect(200);
    const nowhere = await h.http.post('/api/v1/vendors/me/publish').set(as(vendor)).expect(422);
    expect(nowhere.body.errors.map((e: { path: string }) => e.path)).toEqual(['delivery']);
    await h.http
      .patch('/api/v1/vendors/me')
      .set(as(vendor))
      .send({ offersPickup: true, deliveryAreas: STORE_DETAILS.deliveryAreas })
      .expect(200);
    const live = (await h.http.post('/api/v1/vendors/me/publish').set(as(vendor)).expect(200)).body.data;
    expect(live).toMatchObject({ status: 'live', visibleToCustomers: false, verifiedAt: null });

    // Live but not verified: still hidden.
    await storePage(vendor).expect(404);

    const caseId = await applyForVerification(h, vendor);
    const queue = await h.http
      .get('/api/v1/admin/verification/cases?status=pending')
      .set(as(admin))
      .expect(200);
    expect(queue.body.data[0]).toMatchObject({ id: caseId, subjectType: 'vendor', name: STORE_DETAILS.name });
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(as(admin))
      .send({ decision: 'approved' })
      .expect(200);

    const page = (await storePage(vendor).expect(200)).body.data;
    expect(page).toMatchObject({
      name: STORE_DETAILS.name,
      verified: true,
      location: { state: 'Lagos', area: 'Lekki Phase 1' },
      delivery: { offersPickup: true, areas: ['Lekki', 'Ikoyi'], standardFeeKobo: 150_000 },
      products: [],
    });
    // The street address and email stay private, and the phone is masked.
    expect(JSON.stringify(page)).not.toContain('Admiralty Way');
    expect(JSON.stringify(page)).not.toContain('sales@heritagejoinery.ng');
    expect(page.phone).not.toContain('21181180');
  });

  it('asks for fresh documents and hides the store when a verified vendor changes its name', async () => {
    const vendor = await liveStore(h);
    const caseId = await applyForVerification(h, vendor);
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(as(admin))
      .send({ decision: 'approved' })
      .expect(200);
    await storePage(vendor).expect(200);

    // Description changes don't need a new check.
    await h.http
      .patch('/api/v1/vendors/me')
      .set(as(vendor))
      .send({
        description: 'Joinery hardware and timber for Lagos builders, with same-day delivery before 2 PM.',
      })
      .expect(200);
    await storePage(vendor).expect(200);

    await h.http
      .patch('/api/v1/vendors/me')
      .set(as(vendor))
      .send({ name: 'Heritage Hardware Ltd' })
      .expect(200);
    await storePage(vendor).expect(404);
    const mine = (await h.http.get('/api/v1/verification/me').set(as(vendor)).expect(200)).body.data;
    expect(mine).toMatchObject({ id: caseId, status: 'review_required' });
  });

  it('takes a logo and keeps the store to its vendor', async () => {
    const vendor = await liveStore(h);
    const ticket = await h.http
      .post('/api/v1/vendors/me/images/upload')
      .set(as(vendor))
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
    const withLogo = await h.http
      .put('/api/v1/vendors/me/logo')
      .set(as(vendor))
      .send({ key: ticket.body.data.key })
      .expect(200);
    expect(withLogo.body.data.logoUrl).toBeTruthy();

    const customer = await signUpVerified(h);
    await h.http.get('/api/v1/vendors/me').set(as(customer)).expect(403);
    await h.http.get('/api/v1/vendors/me').expect(401);
    // Someone else's upload key is refused.
    const other = await liveStore(h);
    const theirs = await h.http
      .post('/api/v1/vendors/me/images/upload')
      .set(as(other))
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(theirs.body.data.key, JPEG, 'image/jpeg');
    await h.http
      .put('/api/v1/vendors/me/cover')
      .set(as(vendor))
      .send({ key: theirs.body.data.key })
      .expect(422);
  });
});
