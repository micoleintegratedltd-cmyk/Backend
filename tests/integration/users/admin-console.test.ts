import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { readyCustomer } from '../../helpers/marketplace.js';
import { paidOrder } from '../../helpers/orders.js';
import { buyPlan, verifiedBusiness } from '../../helpers/subscriptions.js';
import { addCaseDocument, REQUIRED_DOCUMENTS } from '../../helpers/verification.js';
import { productOnSale, verifiedStore } from '../../helpers/vendors.js';

describe('admin console', () => {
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

  it('lists accounts by type with masked emails and counts each role', async () => {
    const vendor = await signUpVerified(h, { role: 'vendor', fullName: 'Kemi Adebayo' });
    await signUpVerified(h, { role: 'agency', fullName: 'Chinedu Okeke' });
    await signUpVerified(h, { role: 'vendor', fullName: 'Funke Ojo' });

    const vendors = (
      await h.http.get('/api/v1/admin/users/list').query({ role: 'vendor' }).set(as(admin)).expect(200)
    ).body.data;
    expect(vendors.map((u: { fullName: string }) => u.fullName)).toEqual(['Funke Ojo', 'Kemi Adebayo']);
    expect(vendors[1].email).not.toBe(vendor.email);
    expect(vendors[1].email).toMatch(/^.•+.@gmail\.com$/);

    const counts = (await h.http.get('/api/v1/admin/users/counts').set(as(admin)).expect(200)).body.data;
    expect(counts).toMatchObject({ vendor: 2, agency: 1, admin: 1 });
    await h.http.get('/api/v1/admin/users/list').set(as(vendor)).expect(403);
  });

  it('asks for a licence and suggests a field visit in categories admin marks', async () => {
    const { owner, category } = await liveBusiness(h);
    await h.http
      .patch(`/api/v1/admin/catalog/categories/${category.id}`)
      .set(as(admin))
      .send({ licenceRequired: true, fieldCheckRequired: true })
      .expect(200);

    const before = (await h.http.get('/api/v1/verification/me').set(as(owner)).expect(200)).body.data;
    expect(before.requiredDocuments).toEqual([...REQUIRED_DOCUMENTS, 'licence']);
    for (const kind of REQUIRED_DOCUMENTS) await addCaseDocument(h, owner, kind);
    const missing = await h.http.post('/api/v1/verification/me/submit').set(as(owner)).expect(422);
    expect(missing.body.code).toBe('documents_missing');
    expect(missing.body.errors.map((e: { path: string }) => e.path)).toEqual(['licence']);

    await addCaseDocument(h, owner, 'licence');
    await h.http.post('/api/v1/verification/me/submit').set(as(owner)).expect(200);
    const queue = (
      await h.http.get('/api/v1/admin/verification/cases?status=pending').set(as(admin)).expect(200)
    ).body.data;
    expect(queue[0]).toMatchObject({ fieldCheckSuggested: true, licenceRequired: true });
  });

  it('separates plan and shop payments in the payments list', async () => {
    const { owner } = await verifiedBusiness(h, admin);
    await buyPlan(h, owner, 'premium');
    const vendor = await verifiedStore(h, admin, { deliveryAreas: ['Lekki Phase 1'] });
    const productId = await productOnSale(h, vendor, admin);
    const customer = await readyCustomer(h);
    await paidOrder(h, customer, vendor.userId, productId, 1);

    const list = (purpose: string) =>
      h.http.get('/api/v1/admin/payments/transactions').query({ purpose }).set(as(admin)).expect(200);
    const plans = (await list('subscription')).body.data;
    const orders = (await list('order')).body.data;
    expect(plans.map((p: { purpose: string; amountKobo: number }) => [p.purpose, p.amountKobo])).toEqual([
      ['subscription', 1_500_000],
    ]);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ purpose: 'order', status: 'succeeded', jobId: null });
  });
});
