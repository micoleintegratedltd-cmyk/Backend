import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, refreshSession, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { readyCustomer } from '../../helpers/marketplace.js';
import { addToCart, checkout, customerOrder, paidOrder, vendorAct } from '../../helpers/orders.js';
import { payByCheckout } from '../../helpers/payments.js';
import { productOnSale, verifiedStore } from '../../helpers/vendors.js';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('shop orders', () => {
  let h: Harness;
  let admin: SignedInUser;
  let vendor: SignedInUser;
  let customer: SignedInUser;
  let productId: string;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    vendor = await verifiedStore(h, admin, { deliveryAreas: ['Lekki Phase 1', 'Ikoyi'] });
    // ₦29,500 each, 10 in stock.
    productId = await productOnSale(h, vendor, admin, { stock: 10, lowStockAt: 2 });
    customer = await readyCustomer(h);
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const stock = async () =>
    (await h.http.get(`/api/v1/shop/products/${productId}`).expect(200)).body.data.inStock as number;
  const later = async (seconds: number) => {
    h.clock.advance(seconds);
    await h.container.sweep();
    for (const user of [admin, vendor, customer]) await refreshSession(h, user);
  };
  const notices = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(as(user)).expect(200)).body.data as { type: string }[];

  it('takes an order from payment to the vendor being paid', async () => {
    await addToCart(h, customer, productId, 2);
    const cart = (await h.http.get('/api/v1/cart').set(as(customer)).expect(200)).body.data;
    expect(cart[0]).toMatchObject({ store: { id: vendor.userId }, itemsKobo: 5_900_000 });

    const placed = (await checkout(h, customer, vendor.userId)).body.data;
    // ₦59,000 for two, plus the store's ₦1,500 delivery fee.
    expect(placed).toMatchObject({
      status: 'awaiting_payment',
      fulfilment: 'standard',
      money: { itemsKobo: 5_900_000, deliveryKobo: 150_000, totalKobo: 6_050_000 },
    });
    expect(placed.deliveryAddress).toContain('Admiralty Way');
    // The stock is held while the customer pays, and the vendor doesn't see the order yet.
    expect(await stock()).toBe(8);
    expect((await h.http.get('/api/v1/vendors/me/orders').set(as(vendor)).expect(200)).body.data).toEqual([]);

    await payByCheckout(h, customer, placed.paymentId);
    const paid = await customerOrder(h, customer, placed.id);
    expect(paid.status).toBe('paid');
    expect((await h.http.get('/api/v1/cart').set(as(customer)).expect(200)).body.data).toEqual([]);
    expect((await notices(vendor))[0]).toMatchObject({ type: 'order_new' });

    const vendorView = (
      await h.http.get(`/api/v1/vendors/me/orders/${placed.id}`).set(as(vendor)).expect(200)
    ).body.data;
    expect(vendorView).toMatchObject({ status: 'paid', customer: { firstName: 'Amaka' } });
    expect(vendorView.deliveryAddress).toContain('Admiralty Way');

    // Pickup steps don't apply to a delivery.
    await vendorAct(h, vendor, placed.id, 'accept').expect(200);
    expect((await vendorAct(h, vendor, placed.id, 'ready').expect(409)).body.code).toBe('order_fulfilment');
    await vendorAct(h, vendor, placed.id, 'dispatch', {
      riderName: 'Musa',
      riderPhone: '08055550101',
    }).expect(200);
    const outForDelivery = await customerOrder(h, customer, placed.id);
    expect(outForDelivery).toMatchObject({
      status: 'dispatched',
      rider: { name: 'Musa', phone: '08055550101' },
    });
    await vendorAct(h, vendor, placed.id, 'delivered').expect(200);
    expect((await notices(customer))[0]).toMatchObject({ type: 'order_delivered' });

    const done = (await h.http.post(`/api/v1/orders/${placed.id}/confirm`).set(as(customer)).expect(200)).body
      .data;
    expect(done.status).toBe('completed');
    const earnings = (await h.http.get('/api/v1/banking/earnings').set(as(vendor)).expect(200)).body.data;
    expect(earnings.earnedKobo).toBe(6_050_000);
    expect(done.timeline.map((e: { type: string }) => e.type)).toEqual([
      'order_placed',
      'order_paid',
      'order_accepted',
      'order_dispatched',
      'order_delivered',
      'order_confirmed',
    ]);

    const sales = (await h.http.get('/api/v1/vendors/me/sales').set(as(vendor)).expect(200)).body.data;
    expect(sales).toMatchObject({ todayKobo: 6_050_000, ordersThisMonth: 1, completedThisMonth: 1 });
  });

  it('handles pickup, and confirms by itself 3 days after delivery', async () => {
    const orderId = await paidOrder(h, customer, vendor.userId, productId, 1, { fulfilment: 'pickup' });
    expect((await customerOrder(h, customer, orderId)).money).toMatchObject({
      deliveryKobo: 0,
      totalKobo: 2_950_000,
    });
    await vendorAct(h, vendor, orderId, 'accept').expect(200);
    expect(
      (
        await vendorAct(h, vendor, orderId, 'dispatch', {
          riderName: 'Musa',
          riderPhone: '08055550101',
        }).expect(409)
      ).body.code,
    ).toBe('order_fulfilment');
    await vendorAct(h, vendor, orderId, 'ready').expect(200);
    await vendorAct(h, vendor, orderId, 'delivered').expect(200);

    await later(3 * DAY + HOUR);
    const done = await customerOrder(h, customer, orderId);
    expect(done.status).toBe('completed');
    expect(done.timeline.at(-1).type).toBe('order_auto_confirmed');
  });

  it('refunds and restocks when the vendor rejects or misses the 2-hour window', async () => {
    const rejected = await paidOrder(h, customer, vendor.userId, productId, 2);
    expect(await stock()).toBe(8);
    await vendorAct(h, vendor, rejected, 'reject', { reason: 'Stock is lower than the order' }).expect(200);
    expect(await customerOrder(h, customer, rejected)).toMatchObject({
      status: 'rejected',
      rejectReason: 'Stock is lower than the order',
    });
    expect(await stock()).toBe(10);
    expect((await notices(customer))[0]).toMatchObject({ type: 'order_rejected' });

    const missed = await paidOrder(h, customer, vendor.userId, productId, 3);
    await later(2 * HOUR + MINUTE);
    expect((await customerOrder(h, customer, missed)).status).toBe('expired');
    expect(await stock()).toBe(10);
    expect((await notices(vendor))[0]).toMatchObject({ type: 'order_missed' });
    // Too late to accept now.
    await vendorAct(h, vendor, missed, 'accept').expect(409);

    // The refunds went back as card refunds on the payments.
    const refunds = await h.container.db.prisma.cardRefund.findMany({
      where: { customerId: customer.userId },
    });
    expect(refunds.map((r) => Number(r.amountKobo)).sort((a, b) => a - b)).toEqual([6_050_000, 9_000_000]);
  });

  it('lets unpaid stock go after 30 minutes and keeps the cart', async () => {
    await addToCart(h, customer, productId, 4);
    const placed = (await checkout(h, customer, vendor.userId)).body.data;
    expect(await stock()).toBe(6);
    await later(31 * MINUTE);
    expect(await stock()).toBe(10);
    expect((await h.http.get('/api/v1/orders').set(as(customer)).expect(200)).body.data).toEqual([]);
    const cart = (await h.http.get('/api/v1/cart').set(as(customer)).expect(200)).body.data;
    expect(cart[0].lines[0]).toMatchObject({ productId, quantity: 4, available: true });
    // The old payment link no longer works.
    await h.http.post(`/api/v1/payments/${placed.paymentId}/checkout`).set(as(customer)).expect(409);
  });

  it('refuses what checkout cannot deliver, and keeps orders to their people', async () => {
    // More than in stock.
    expect(
      (await h.http.post('/api/v1/cart').set(as(customer)).send({ productId, quantity: 11 }).expect(422)).body
        .code,
    ).toBe('not_enough_stock');
    await addToCart(h, customer, productId, 1);
    // Outside the delivery areas.
    const far = await verifiedStore(h, admin, { name: 'Far Away Hardware', deliveryAreas: ['Ikeja'] });
    const farProduct = await productOnSale(h, far, admin, { stock: 5 });
    await addToCart(h, customer, farProduct, 1);
    expect((await checkout(h, customer, far.userId, {}, 422)).body.code).toBe('outside_delivery_area');
    // Same-day isn't free for everyone.
    const noSameDay = await verifiedStore(h, admin, {
      name: 'Slow Hardware',
      deliveryAreas: ['Lekki Phase 1'],
      sameDayFeeKobo: null,
    });
    const slowProduct = await productOnSale(h, noSameDay, admin, { stock: 5 });
    await addToCart(h, customer, slowProduct, 1);
    expect((await checkout(h, customer, noSameDay.userId, { fulfilment: 'same_day' }, 422)).body.code).toBe(
      'no_same_day',
    );

    const orderId = await paidOrder(h, customer, vendor.userId, productId, 1);
    // Another vendor and another customer can't see or act on it.
    await h.http.get(`/api/v1/vendors/me/orders/${orderId}`).set(as(far)).expect(404);
    await vendorAct(h, far, orderId, 'accept').expect(404);
    const stranger = await readyCustomer(h, 'Tunde Bakare');
    await h.http.get(`/api/v1/orders/${orderId}`).set(as(stranger)).expect(404);
    await h.http.post(`/api/v1/orders/${orderId}/confirm`).set(as(stranger)).expect(404);
    await h.http.get('/api/v1/vendors/me/orders').set(as(customer)).expect(403);
    await h.http.get('/api/v1/cart').set(as(vendor)).expect(403);
  });
});
