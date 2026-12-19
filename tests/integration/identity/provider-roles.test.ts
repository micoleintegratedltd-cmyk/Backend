import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signUpVerified } from '../../helpers/identity.js';

describe('provider account types', () => {
  let h: Harness;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.close());

  it('lets businesses and vendors sign up, but not staff, officers or admins', async () => {
    for (const role of ['sme', 'agency', 'vendor']) {
      const user = await signUpVerified(h, { role });
      const me = await h.http.get('/api/v1/auth/me').set(bearer(user.accessToken)).expect(200);
      expect(me.body.data).toMatchObject({ roles: [role], activeRole: role });
    }
    for (const role of ['agency_staff', 'field_verifier', 'admin']) {
      const res = await h.http
        .post('/api/v1/auth/signup')
        .send({ role, fullName: 'Musa Ibrahim', email: `${role}@example.com`, password: 'Str0ngPassword' })
        .expect(422);
      expect(res.body.code).toBe('validation_failed');
    }
  });

  it('keeps one provider type per account, while any of them can add customer', async () => {
    const business = await signUpVerified(h, { role: 'sme' });
    const clash = await h.http
      .post('/api/v1/auth/roles')
      .set(bearer(business.accessToken))
      .send({ role: 'artisan' })
      .expect(422);
    expect(clash.body.code).toBe('role_clash');
    await h.http
      .post('/api/v1/auth/roles')
      .set(bearer(business.accessToken))
      .send({ role: 'agency' })
      .expect(422);
    await h.http
      .post('/api/v1/auth/roles')
      .set(bearer(business.accessToken))
      .send({ role: 'customer' })
      .expect(201);
    await h.http
      .post('/api/v1/auth/roles')
      .set(bearer(business.accessToken))
      .send({ role: 'vendor' })
      .expect(201);

    const artisan = await signUpVerified(h, { role: 'artisan' });
    await h.http
      .post('/api/v1/auth/roles')
      .set(bearer(artisan.accessToken))
      .send({ role: 'sme' })
      .expect(422);
    await h.http
      .post('/api/v1/auth/roles')
      .set(bearer(artisan.accessToken))
      .send({ role: 'agency_staff' })
      .expect(422);
  });

  it('opens provider routes to sole businesses and agencies, and keeps customers out', async () => {
    const business = await signUpVerified(h, { role: 'sme' });
    const agency = await signUpVerified(h, { role: 'agency' });
    const customer = await signUpVerified(h, { role: 'customer' });
    for (const user of [business, agency]) {
      for (const path of [
        '/artisans/me/requests',
        '/banking/earnings',
        '/conversations',
        '/jobs',
        '/disputes',
      ]) {
        const res = await h.http.get(`/api/v1${path}`).set(bearer(user.accessToken));
        expect([path, res.status]).toEqual([path, 200]);
      }
    }
    const refused = await h.http
      .get('/api/v1/artisans/me/requests')
      .set(bearer(customer.accessToken))
      .expect(403);
    expect(refused.body.code).toBe('role_required');
    // Vendors are paid out, so they see their earnings, but they don't take job requests.
    const vendor = await signUpVerified(h, { role: 'vendor' });
    await h.http.get('/api/v1/artisans/me/requests').set(bearer(vendor.accessToken)).expect(403);
    await h.http.get('/api/v1/banking/earnings').set(bearer(vendor.accessToken)).expect(200);
  });
});
