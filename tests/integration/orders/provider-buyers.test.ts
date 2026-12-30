import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';
import { addToCart, checkout, customerOrder, paidOrder } from '../../helpers/orders.js';
import { payByCheckout } from '../../helpers/payments.js';
import { productOnSale, verifiedStore } from '../../helpers/vendors.js';

const SITE = {
  line: '14 Bourdillon Road',
  landmark: 'Opposite the filling station',
  area: 'Ikoyi',
  state: 'Lagos',
};

describe('providers buying materials, receipts and VAT', () => {
  let h: Harness;
  let admin: SignedInUser;
  let vendor: SignedInUser;
  let artisan: SignedInUser;
  let productId: string;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    vendor = await verifiedStore(h, admin, { deliveryAreas: ['Lekki Phase 1', 'Ikoyi'] });
    // ₦29,500 each.
    productId = await productOnSale(h, vendor, admin, { stock: 10, lowStockAt: 2 });
    artisan = (
      await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: 'Tunde Bakare', point: NEAR[0], phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const buy = (body: Record<string, unknown>) =>
    h.http
      .post('/api/v1/cart/checkout')
      .set(as(artisan))
      .send({ vendorId: vendor.userId, fulfilment: 'standard', ...body });

  it('lets an artisan buy for a job site, with someone else taking the delivery', async () => {
    await addToCart(h, artisan, productId, 2);
    // Providers have no saved addresses, so they type the site address in.
    expect((await buy({})).body.code).toBe('address_required');
    expect((await buy({ address: { ...SITE, area: 'Ajah' } })).body.code).toBe('outside_delivery_area');
    expect((await buy({ addressId: '01900000-0000-7000-8000-000000000000', address: SITE })).status).toBe(
      422,
    );

    const placed = (
      await buy({ address: SITE, receiverName: 'Femi (site foreman)', receiverPhone: '08031234567' }).expect(
        201,
      )
    ).body.data;
    expect(placed).toMatchObject({
      receiver: { name: 'Femi (site foreman)', phone: '+2348031234567' },
      receiptNumber: null,
      money: { totalKobo: 6_050_000, vatKobo: 0 },
    });
    expect(placed.deliveryAddress).toBe('14 Bourdillon Road, Opposite the filling station, Ikoyi, Lagos');

    await payByCheckout(h, artisan, placed.paymentId);
    const paid = await customerOrder(h, artisan, placed.id);
    expect(paid).toMatchObject({ status: 'paid', receiptNumber: 'AMR-0000001' });

    const forVendor = (await h.http.get(`/api/v1/vendors/me/orders/${placed.id}`).set(as(vendor)).expect(200))
      .body.data;
    expect(forVendor).toMatchObject({
      receiver: { name: 'Femi (site foreman)', phone: '+2348031234567' },
      receiptNumber: 'AMR-0000001',
    });

    // The artisan can ask the store about it.
    await h.http.post('/api/v1/conversations').set(as(artisan)).send({ vendorId: vendor.userId }).expect(200);
    const mine = (await h.http.get('/api/v1/orders').set(as(artisan)).expect(200)).body.data as {
      id: string;
    }[];
    expect(mine.map((order) => order.id)).toEqual([placed.id]);
  });

  it('numbers receipts in order and shows the VAT inside the price for VAT-registered stores', async () => {
    const customer = await readyCustomer(h);
    const first = await paidOrder(h, customer, vendor.userId, productId, 2);
    expect((await customerOrder(h, customer, first)).money.vatKobo).toBe(0);

    const store = await h.http
      .patch('/api/v1/vendors/me')
      .set(as(vendor))
      .send({ vatRegistered: true })
      .expect(200);
    expect(store.body.data.vatRegistered).toBe(true);
    const second = await paidOrder(h, customer, vendor.userId, productId, 2);
    const order = await customerOrder(h, customer, second);
    // ₦60,500 including VAT: the VAT part is 7.5/107.5 of it.
    expect(order).toMatchObject({
      receiptNumber: 'AMR-0000002',
      money: { totalKobo: 6_050_000, vatKobo: Math.round((6_050_000 * 7.5) / 107.5) },
    });

    // An unpaid order has no receipt number yet.
    await addToCart(h, customer, productId, 1);
    const unpaid = (await checkout(h, customer, vendor.userId)).body.data;
    expect(unpaid.receiptNumber).toBeNull();
  });
});
