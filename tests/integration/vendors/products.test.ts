import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { applyForVerification } from '../../helpers/verification.js';
import {
  addProductImage,
  draftProduct,
  liveStore,
  productOnSale,
  verifiedStore,
} from '../../helpers/vendors.js';

describe('vendor products', () => {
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
  const mine = (vendor: SignedInUser, id = '', path = '') =>
    `/api/v1/vendors/me/products${id ? `/${id}` : ''}${path}`;
  const shop = (id: string) => h.http.get(`/api/v1/shop/products/${id}`);
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(as(user)).expect(200)).body.data as { type: string }[];

  it('takes a product through review, rejection, correction and approval, and shows it only once the store is verified', async () => {
    const vendor = await liveStore(h);
    const created = await h.http
      .post(mine(vendor))
      .set(as(vendor))
      .send({ name: 'Exterior weather paint 4L', category: 'paint-finishes', sku: 'HJ-PT-011' })
      .expect(201);
    const id = created.body.data.id as string;
    expect(created.body.data).toMatchObject({ status: 'draft' });
    expect(created.body.data.missingForReview).toEqual(['description', 'priceKobo', 'images']);
    expect(
      (
        await h.http
          .post(mine(vendor, id, '/submit'))
          .set(as(vendor))
          .expect(422)
      ).body.code,
    ).toBe('product_incomplete');

    await h.http
      .patch(mine(vendor, id))
      .set(as(vendor))
      .send({
        description: 'Water-based exterior emulsion, 10-year weather protection.',
        priceKobo: 3_200_000,
        stock: 30,
      })
      .expect(200);
    await addProductImage(h, vendor, id);
    const sent = (
      await h.http
        .post(mine(vendor, id, '/submit'))
        .set(as(vendor))
        .expect(200)
    ).body.data;
    expect(sent.status).toBe('in_review');

    const queue = (await h.http.get('/api/v1/admin/products').set(as(admin)).expect(200)).body.data;
    expect(queue.map((p: { id: string }) => p.id)).toEqual([id]);
    await h.http.post(`/api/v1/admin/products/${id}/reject`).set(as(vendor)).send({ note: 'x' }).expect(403);
    await h.http
      .post(`/api/v1/admin/products/${id}/reject`)
      .set(as(admin))
      .send({ note: 'Show the tin with its label clearly.' })
      .expect(200);
    expect((await notices(vendor))[0]).toMatchObject({ type: 'product_rejected' });
    const rejected = (await h.http.get(mine(vendor, id)).set(as(vendor)).expect(200)).body.data;
    expect(rejected).toMatchObject({
      status: 'rejected',
      reviewNote: 'Show the tin with its label clearly.',
    });

    await addProductImage(h, vendor, id);
    await h.http
      .post(mine(vendor, id, '/submit'))
      .set(as(vendor))
      .expect(200);
    const approved = await h.http.post(`/api/v1/admin/products/${id}/approve`).set(as(admin)).expect(200);
    expect(approved.body.data).toMatchObject({ status: 'active', reviewNote: null });
    expect((await notices(vendor))[0]).toMatchObject({ type: 'product_approved' });
    const record = await h.http.get(`/api/v1/admin/decisions?subjectId=${id}`).set(as(admin)).expect(200);
    expect(record.body.data.map((d: { action: string }) => d.action)).toEqual([
      'products.approved',
      'products.rejected',
    ]);

    // Approved, but the store isn't verified yet.
    await shop(id).expect(404);
    const caseId = await applyForVerification(h, vendor);
    await h.http
      .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
      .set(as(admin))
      .send({ decision: 'approved' })
      .expect(200);
    const page = (await shop(id).expect(200)).body.data;
    expect(page).toMatchObject({ name: 'Exterior weather paint 4L', priceKobo: 3_200_000, inStock: 30 });
    expect(page.images).toHaveLength(2);
    expect(page).not.toHaveProperty('reviewNote');
  });

  it('keeps price and stock edits live, but sends big changes back to review', async () => {
    const vendor = await verifiedStore(h, admin);
    const id = await productOnSale(h, vendor, admin);

    const priced = await h.http
      .patch(mine(vendor, id, '/stock'))
      .set(as(vendor))
      .send({ priceKobo: 2_800_000 })
      .expect(200);
    expect(priced.body.data.status).toBe('active');
    expect((await shop(id).expect(200)).body.data.priceKobo).toBe(2_800_000);

    const changed = await h.http
      .patch(mine(vendor, id))
      .set(as(vendor))
      .send({ description: 'Heavy-sprung lever handle, 72 mm backset, now with a matt black option.' })
      .expect(200);
    expect(changed.body.data.status).toBe('in_review');
    await shop(id).expect(404);
    await h.http.post(`/api/v1/admin/products/${id}/approve`).set(as(admin)).expect(200);
    await shop(id).expect(200);

    // A new photo is a big change too.
    await addProductImage(h, vendor, id);
    expect((await h.http.get(mine(vendor, id)).set(as(vendor)).expect(200)).body.data.status).toBe(
      'in_review',
    );
  });

  it('warns about low stock, hides sold-out products and lets the vendor take products off sale', async () => {
    const vendor = await verifiedStore(h, admin);
    const id = await productOnSale(h, vendor, admin, { stock: 10, lowStockAt: 5 });

    await h.http
      .patch(mine(vendor, id, '/stock'))
      .set(as(vendor))
      .send({ stock: 4 })
      .expect(200);
    expect((await notices(vendor))[0]).toMatchObject({ type: 'stock_low' });
    const low = (await h.http.get(mine(vendor)).query({ stock: 'low' }).set(as(vendor)).expect(200)).body
      .data;
    expect(low.map((p: { id: string }) => p.id)).toEqual([id]);

    await h.http
      .patch(mine(vendor, id, '/stock'))
      .set(as(vendor))
      .send({ stock: 0 })
      .expect(200);
    expect((await notices(vendor))[0]).toMatchObject({ type: 'stock_out' });
    await shop(id).expect(404);
    const summary = (
      await h.http
        .get(mine(vendor, '', '/summary'))
        .set(as(vendor))
        .expect(200)
    ).body.data;
    expect(summary).toMatchObject({ counts: { active: 1 }, stockAlerts: [{ id, level: 'out', stock: 0 }] });

    await h.http
      .patch(mine(vendor, id, '/stock'))
      .set(as(vendor))
      .send({ stock: 20 })
      .expect(200);
    await shop(id).expect(200);
    await h.http
      .post(mine(vendor, id, '/deactivate'))
      .set(as(vendor))
      .expect(200);
    await shop(id).expect(404);
    await h.http
      .post(mine(vendor, id, '/activate'))
      .set(as(vendor))
      .expect(200);
    await shop(id).expect(200);
    const store = (await h.http.get(`/api/v1/shop/stores/${vendor.userId}`).expect(200)).body.data;
    expect(store.products.map((p: { id: string }) => p.id)).toEqual([id]);
  });

  it('deletes products, keeps SKUs unique, and keeps each vendor to their own products', async () => {
    const vendor = await verifiedStore(h, admin);
    const id = await productOnSale(h, vendor, admin, { sku: 'HJ-HD-014' });

    const clash = await h.http
      .post(mine(vendor))
      .set(as(vendor))
      .send({ name: 'Another handle', sku: 'HJ-HD-014' })
      .expect(409);
    expect(clash.body.code).toBe('sku_taken');

    // Another vendor can use the same SKU, but can't see or change this product.
    const other = await liveStore(h);
    await draftProduct(h, other, { sku: 'HJ-HD-014' });
    await h.http.get(mine(other, id)).set(as(other)).expect(404);
    await h.http.patch(mine(other, id)).set(as(other)).send({ name: 'Mine now' }).expect(404);
    await h.http.delete(mine(other, id)).set(as(other)).expect(404);

    const customer = await signUpVerified(h);
    await h.http.get(mine(customer)).set(as(customer)).expect(403);
    await h.http.get('/api/v1/admin/products').set(as(vendor)).expect(403);

    await h.http.delete(mine(vendor, id)).set(as(vendor)).expect(204);
    await h.http.get(mine(vendor, id)).set(as(vendor)).expect(404);
    await shop(id).expect(404);
    // The row is still there for past orders, and the SKU is free again.
    const row = await h.container.db.prisma.product.findUnique({ where: { id } });
    expect(row?.status).toBe('deleted');
    await h.http
      .post(mine(vendor))
      .set(as(vendor))
      .send({ name: 'Replacement handle', sku: 'HJ-HD-014' })
      .expect(201);
  });
});
