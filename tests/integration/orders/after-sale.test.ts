import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, refreshSession, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { readyCustomer } from '../../helpers/marketplace.js';
import { customerOrder, paidOrder, vendorAct } from '../../helpers/orders.js';
import { liveStore, productOnSale, verifiedStore } from '../../helpers/vendors.js';

const DAY = 24 * 60 * 60;

describe('after the sale', () => {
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
    vendor = await verifiedStore(h, admin, { deliveryAreas: ['Lekki Phase 1'] });
    // ₦29,500 each, 10 in stock.
    productId = await productOnSale(h, vendor, admin, { stock: 10 });
    customer = await readyCustomer(h);
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const stock = async () =>
    (await h.http.get(`/api/v1/shop/products/${productId}`).expect(200)).body.data.inStock as number;
  const customerAct = (orderId: string, path: string, body: object = {}) =>
    h.http.post(`/api/v1/orders/${orderId}/${path}`).set(as(customer)).send(body);
  const earned = async () =>
    (await h.http.get('/api/v1/banking/earnings').set(as(vendor)).expect(200)).body.data.earnedKobo as number;
  const pickupOrder = () => paidOrder(h, customer, vendor.userId, productId, 1, { fulfilment: 'pickup' });
  const deliveredPickup = async () => {
    const id = await pickupOrder();
    await vendorAct(h, vendor, id, 'accept').expect(200);
    await vendorAct(h, vendor, id, 'ready').expect(200);
    await vendorAct(h, vendor, id, 'delivered').expect(200);
    return id;
  };
  const dispatched = async () => {
    const id = await paidOrder(h, customer, vendor.userId, productId, 1);
    await vendorAct(h, vendor, id, 'accept').expect(200);
    await vendorAct(h, vendor, id, 'dispatch', { riderName: 'Musa', riderPhone: '08055550101' }).expect(200);
    return id;
  };

  it('cancels for free before dispatch, and asks the vendor after', async () => {
    const early = await paidOrder(h, customer, vendor.userId, productId, 2);
    await customerAct(early, 'cancel', { reason: 'Ordered by mistake' }).expect(200);
    expect(await customerOrder(h, customer, early)).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Ordered by mistake',
    });
    expect(await stock()).toBe(10);

    // On the way: the customer can only ask.
    const onTheWay = await dispatched();
    const asked = (await customerAct(onTheWay, 'cancel', { reason: 'No longer needed' }).expect(200)).body
      .data;
    expect(asked).toMatchObject({ status: 'dispatched', cancelRequest: { note: 'No longer needed' } });
    await customerAct(onTheWay, 'cancel', { reason: 'Again' }).expect(409);
    await vendorAct(h, vendor, onTheWay, 'cancel-request', { agree: false }).expect(200);
    expect(await customerOrder(h, customer, onTheWay)).toMatchObject({
      status: 'dispatched',
      cancelRequest: null,
    });

    const agreed = await dispatched();
    await customerAct(agreed, 'cancel', { reason: 'Found it cheaper' }).expect(200);
    await vendorAct(h, vendor, agreed, 'cancel-request', { agree: true }).expect(200);
    expect((await customerOrder(h, customer, agreed)).status).toBe('cancelled');

    // The vendor can call off an order they accepted.
    const accepted = await paidOrder(h, customer, vendor.userId, productId, 1);
    await vendorAct(h, vendor, accepted, 'accept').expect(200);
    await vendorAct(h, vendor, accepted, 'cancel', { reason: 'The last one was damaged' }).expect(200);
    expect((await customerOrder(h, customer, accepted)).status).toBe('cancelled');

    const refunds = await h.container.db.prisma.cardRefund.findMany({
      where: { customerId: customer.userId },
    });
    expect(refunds).toHaveLength(3);
    expect(await earned()).toBe(0);
  });

  it('holds the money while a problem is sorted out with a replacement', async () => {
    const id = await deliveredPickup();
    await customerAct(id, 'issue', { reason: 'damaged', note: 'The handle is scratched.' }).expect(201);
    // The 3-day auto-confirm stops while the problem is open.
    h.clock.advance(4 * DAY);
    await h.container.sweep();
    for (const user of [admin, vendor, customer]) await refreshSession(h, user);
    expect(await customerOrder(h, customer, id)).toMatchObject({
      status: 'issue',
      issue: { status: 'open', reason: 'damaged' },
    });

    await vendorAct(h, vendor, id, 'issue/replace', { note: 'Bring it back and take a new one.' }).expect(
      200,
    );
    expect((await customerOrder(h, customer, id)).status).toBe('accepted');
    await vendorAct(h, vendor, id, 'ready').expect(200);
    await vendorAct(h, vendor, id, 'delivered').expect(200);
    await customerAct(id, 'confirm').expect(200);
    expect(await customerOrder(h, customer, id)).toMatchObject({
      status: 'completed',
      issue: { status: 'resolved' },
    });
    expect(await earned()).toBe(2_950_000);
  });

  it("lets AskMico decide when a part refund isn't enough", async () => {
    const id = await deliveredPickup();
    await customerAct(id, 'issue', { reason: 'missing_items' }).expect(201);
    expect(
      (await vendorAct(h, vendor, id, 'issue/refund', { amountKobo: 2_950_000 }).expect(422)).body.code,
    ).toBe('refund_too_large');
    await vendorAct(h, vendor, id, 'issue/refund', {
      amountKobo: 500_000,
      note: 'For the missing screws.',
    }).expect(200);
    expect(await customerOrder(h, customer, id)).toMatchObject({
      status: 'delivered',
      issue: { status: 'partly_refunded', refundedKobo: 500_000 },
    });

    await customerAct(id, 'issue/escalate', { note: 'Half the set is missing.' }).expect(200);
    const queue = (await h.http.get('/api/v1/admin/orders/issues').set(as(admin)).expect(200)).body.data;
    expect(queue.map((row: { order: { id: string } }) => row.order.id)).toEqual([id]);
    await h.http
      .post(`/api/v1/admin/orders/${id}/decision`)
      .set(as(vendor))
      .send({ refundKobo: 1, note: 'x x x' })
      .expect(403);

    // ₦24,500 is still held: ₦10,000 more back to the customer, ₦14,500 to the vendor.
    await h.http
      .post(`/api/v1/admin/orders/${id}/decision`)
      .set(as(admin))
      .send({ refundKobo: 1_000_000, note: 'Customer showed photos of the open box.' })
      .expect(200);
    expect(await customerOrder(h, customer, id)).toMatchObject({
      status: 'completed',
      issue: { status: 'resolved', refundedKobo: 1_500_000 },
    });
    expect(await earned()).toBe(1_450_000);
    const record = await h.http.get(`/api/v1/admin/decisions?subjectId=${id}`).set(as(admin)).expect(200);
    expect(record.body.data[0]).toMatchObject({ action: 'orders.issue_decided', intact: true });
  });

  it('takes one review per completed order and shows the averages', async () => {
    const id = await deliveredPickup();
    await customerAct(id, 'review', { store: { rating: 5 } }).expect(409);
    await customerAct(id, 'confirm').expect(200);
    const other = await productOnSale(h, vendor, admin, { name: 'Teak planks', category: 'timber' });
    expect(
      (
        await customerAct(id, 'review', {
          store: { rating: 5 },
          products: [{ productId: other, rating: 1 }],
        }).expect(422)
      ).body.code,
    ).toBe('not_in_order');
    await customerAct(id, 'review', {
      store: { rating: 5, comment: 'Fast and friendly.' },
      products: [{ productId, rating: 4, comment: 'Solid and heavy.' }],
    }).expect(201);
    expect((await customerAct(id, 'review', { store: { rating: 1 } }).expect(409)).body.code).toBe(
      'already_reviewed',
    );

    expect((await h.http.get(`/api/v1/shop/products/${productId}`).expect(200)).body.data.rating).toEqual({
      average: 4,
      count: 1,
    });
    const store = (await h.http.get(`/api/v1/shop/stores/${vendor.userId}`).expect(200)).body.data;
    expect(store.rating).toEqual({ average: 5, count: 1 });
    const reviews = (await h.http.get(`/api/v1/shop/reviews/products/${productId}`).expect(200)).body.data;
    expect(reviews).toEqual([expect.objectContaining({ rating: 4, comment: 'Solid and heavy.' })]);
    expect(JSON.stringify(reviews)).not.toContain(customer.userId);
  });

  it('lets a customer message a store, and the vendor reply', async () => {
    const opened = (
      await h.http
        .post('/api/v1/conversations')
        .set(as(customer))
        .send({ vendorId: vendor.userId })
        .expect(200)
    ).body.data;
    expect(opened).toMatchObject({ kind: 'shop', projectId: null });
    await h.http
      .post(`/api/v1/conversations/${opened.id}/messages`)
      .set(as(customer))
      .send({ body: 'Do you have the matt black one?' })
      .expect(201);

    const inbox = (await h.http.get('/api/v1/conversations').set(as(vendor)).expect(200)).body.data;
    expect(inbox.map((c: { id: string }) => c.id)).toEqual([opened.id]);
    await h.http
      .post(`/api/v1/conversations/${opened.id}/messages`)
      .set(as(vendor))
      .send({ body: 'Yes, from Monday.' })
      .expect(201);
    const thread = (
      await h.http.get(`/api/v1/conversations/${opened.id}/messages`).set(as(customer)).expect(200)
    ).body.data;
    expect(thread.messages ?? thread).toHaveLength(2);

    // Opening again returns the same chat; vendors can't start one, and hidden stores can't be messaged.
    const again = (
      await h.http
        .post('/api/v1/conversations')
        .set(as(customer))
        .send({ vendorId: vendor.userId })
        .expect(200)
    ).body.data;
    expect(again.id).toBe(opened.id);
    await h.http.post('/api/v1/conversations').set(as(vendor)).send({ vendorId: vendor.userId }).expect(403);
    const hidden = await liveStore(h);
    await h.http
      .post('/api/v1/conversations')
      .set(as(customer))
      .send({ vendorId: hidden.userId })
      .expect(404);
  });
});
