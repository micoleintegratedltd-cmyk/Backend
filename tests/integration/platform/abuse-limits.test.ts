import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { agencyRoles, invite } from '../../helpers/agencies.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { readyCustomer } from '../../helpers/marketplace.js';
import { addToCart, checkout } from '../../helpers/orders.js';
import { productOnSale, verifiedStore } from '../../helpers/vendors.js';

// Limits on the routes that send email, hold stock or reach other people.
describe('abuse limits', () => {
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

  it('caps staff invite emails at 30 an hour per agency, resends included', async () => {
    const { owner } = await liveBusiness(h, { role: 'agency', name: 'PrimeCare Facility Agency' });
    const roles = await agencyRoles(h, owner);
    const { staffId } = await invite(h, owner, roles['worker']!);
    for (let i = 0; i < 29; i += 1) {
      await h.http.post(`/api/v1/agency/staff/${staffId}/resend-invite`).set(as(owner)).expect(200);
    }
    await h.http.post(`/api/v1/agency/staff/${staffId}/resend-invite`).set(as(owner)).expect(429);
  });

  it('lets a customer hold stock in at most 3 unpaid checkouts', async () => {
    const vendor = await verifiedStore(h, admin, { deliveryAreas: ['Lekki Phase 1'] });
    const productId = await productOnSale(h, vendor, admin, { stock: 10 });
    const customer = await readyCustomer(h);
    await addToCart(h, customer, productId, 1);
    for (let i = 0; i < 3; i += 1) await checkout(h, customer, vendor.userId);
    const refused = await checkout(h, customer, vendor.userId, {}, 422);
    expect(refused.body.code).toBe('too_many_unpaid');
  });

  it('caps new store chats at 50 a day per customer', async () => {
    const vendor = await verifiedStore(h, admin);
    const customer = await readyCustomer(h);
    for (let i = 0; i < 50; i += 1) {
      await h.http
        .post('/api/v1/conversations')
        .set(as(customer))
        .send({ vendorId: vendor.userId })
        .expect(200);
    }
    await h.http
      .post('/api/v1/conversations')
      .set(as(customer))
      .send({ vendorId: vendor.userId })
      .expect(429);
  });
});
