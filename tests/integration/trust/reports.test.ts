import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signInAdminWith, type SignedInUser } from '../../helpers/identity.js';
import { completedJob } from '../../helpers/jobs.js';
import { NEAR, nextPhone, postProject, readyCustomer } from '../../helpers/marketplace.js';
import { paidOrder, vendorAct } from '../../helpers/orders.js';
import { productOnSale, verifiedStore } from '../../helpers/vendors.js';
import type { JsonView } from '../../helpers/trust.js';

describe('reports and the trust and safety queue', () => {
  let h: Harness;
  let admin: SignedInUser;
  let ops: SignedInUser;
  let artisan: SignedInUser;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    admin = await signInAdmin(h);
    ops = await signInAdminWith(h, ['operations']);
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
  const report = (user: SignedInUser, body: Record<string, unknown>) =>
    h.http.post('/api/v1/reports').set(as(user)).send(body);
  const queue = async (query = '') =>
    (await h.http.get(`/api/v1/admin/trust/cases${query}`).set(as(ops)).expect(200)).body as JsonView;
  const details = async (id: string) =>
    (await h.http.get(`/api/v1/admin/trust/cases/${id}`).set(as(ops)).expect(200)).body.data as JsonView;
  const act = (id: string, body: Record<string, unknown>, user = ops) =>
    h.http.post(`/api/v1/admin/trust/cases/${id}/actions`).set(as(user)).send(body);
  const caseFor = async (targetId: string) =>
    ((await queue('?limit=100')).data as { id: string; targetId: string }[]).find(
      (row) => row.targetId === targetId,
    )!;
  const notices = async (user: SignedInUser) =>
    (
      (await h.http.get('/api/v1/notifications').set(as(user)).expect(200)).body.data as { type: string }[]
    ).map((item) => item.type);

  const chatMessage = async (customer: SignedInUser, text: string) => {
    const project = (
      await postProject(h, customer, { providerId: artisan.userId, title: `Chat ${text.slice(0, 20)}` })
    ).body.data as JsonView;
    const chat = await h.http
      .post('/api/v1/conversations')
      .set(as(customer))
      .send({ projectId: project.id, providerId: artisan.userId })
      .expect(200);
    const sent = await h.http
      .post(`/api/v1/conversations/${chat.body.data.id}/messages`)
      .set(as(artisan))
      .send({ body: text })
      .expect(201);
    return { conversationId: chat.body.data.id as string, messageId: sent.body.data.id as string };
  };

  it('takes a report of a chat message once and lets the team remove it', async () => {
    const customer = await readyCustomer(h, 'Folake Adeyemi');
    const { conversationId, messageId } = await chatMessage(
      customer,
      'Pay me outside the app, it is cheaper.',
    );
    const body = {
      targetType: 'message',
      targetId: messageId,
      reason: 'off_platform_payment',
      note: 'He asked me twice.',
    };

    const filed = await report(customer, body).expect(201);
    expect(filed.body.data).toMatchObject({
      targetType: 'message',
      targetId: messageId,
      reason: 'off_platform_payment',
    });
    expect((await report(customer, body).expect(409)).body.code).toBe('already_reported');
    expect((await report(artisan, body).expect(404)).body.code).toBe('not_found');
    const outsider = await readyCustomer(h, 'Bola Tinubu');
    await report(outsider, body).expect(404);

    // Support admins can't open the trust queue; operations can.
    const support = await signInAdminWith(h, ['support']);
    await h.http.get('/api/v1/admin/trust/cases').set(as(support)).expect(403);
    const counts = (await h.http.get('/api/v1/admin/trust/counts').set(as(ops)).expect(200)).body.data;
    expect(counts).toMatchObject({ all: 1, message: 1, review: 0, fraud_alert: 0 });

    const row = (await queue('?type=message')).data[0];
    expect(row).toMatchObject({
      type: 'message',
      targetId: messageId,
      title: 'Chat message',
      accounts: [{ id: artisan.userId, name: 'Tunde Bakare' }],
      reports: 1,
      risk: 'low',
      status: 'open',
    });
    expect(row.reference).toMatch(/^TR-\d{6}$/);
    expect((await queue('?type=review')).data).toEqual([]);

    const opened = await details(row.id);
    expect(opened).toMatchObject({
      target: {
        type: 'message',
        text: 'Pay me outside the app, it is cheaper.',
        gone: false,
        conversationId,
      },
      reports: [
        { reason: 'off_platform_payment', note: 'He asked me twice.', reporter: { name: 'Folake Adeyemi' } },
      ],
      accounts: [{ id: artisan.userId, restricted: false }],
    });

    expect((await act(row.id, { action: 'remove_content', finding: 'no' }).expect(422)).body.code).toBe(
      'validation_failed',
    );
    const removed = await act(row.id, {
      action: 'remove_content',
      finding: 'Asked the customer to pay off the platform.',
    }).expect(200);
    expect(removed.body.data).toMatchObject({
      status: 'closed',
      outcome: 'content_removed',
      target: { gone: true, text: null },
      history: [
        { action: 'remove_content', finding: 'Asked the customer to pay off the platform.', intact: true },
      ],
    });
    const chat = await h.http
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set(as(customer))
      .expect(200);
    expect(chat.body.data.find((message: { id: string }) => message.id === messageId)).toMatchObject({
      body: null,
      removed: true,
    });
    expect(await notices(artisan)).toContain('content_removed');
    expect(
      (await act(row.id, { action: 'dismiss', finding: 'Changed my mind.' }).expect(409)).body.code,
    ).toBe('case_closed');
    // The message is gone, so it can't be reported again.
    await report(outsider, body).expect(404);
  });

  it('hides a reported review from the profile and the rating', async () => {
    const first = await readyCustomer(h, 'Chidi Okeke');
    const second = await readyCustomer(h, 'Ngozi Eze');
    const reviewOf = async (customer: SignedInUser, overall: number, text: string) => {
      const { jobId } = await completedJob(h, customer, artisan);
      const posted = await h.http
        .post('/api/v1/reviews')
        .set(as(customer))
        .send({
          jobId,
          overall,
          aspects: { quality: overall, punctuality: overall, communication: overall, value: overall },
          text,
        })
        .expect(201);
      return posted.body.data.id as string;
    };
    await reviewOf(first, 5, 'Great work.');
    const bad = await reviewOf(second, 1, 'Total scam, call me on WhatsApp instead.');
    const profile = async () =>
      (await h.http.get(`/api/v1/discovery/providers/${artisan.userId}`).expect(200)).body.data as JsonView;
    expect(await profile()).toMatchObject({ rating: 3, reviewCount: 2 });

    // The artisan reports the review about them.
    expect(
      (await report(second, { targetType: 'review', targetId: bad, reason: 'abusive' }).expect(422)).body
        .code,
    ).toBe('cannot_report_own');
    await report(artisan, { targetType: 'review', targetId: bad, reason: 'fake_or_misleading' }).expect(201);
    const row = await caseFor(bad);
    expect(row).toMatchObject({ type: 'review', title: '1-star review' });
    await act(row.id, { action: 'remove_content', finding: 'Pushes contact off the platform.' }).expect(200);

    expect(await profile()).toMatchObject({ rating: 5, reviewCount: 1 });
    const listed = await h.http.get(`/api/v1/reviews/providers/${artisan.userId}`).expect(200);
    expect(JSON.stringify(listed.body.data)).not.toContain(bad);
    expect(await notices(second)).toContain('content_removed');
  });

  it('hides a reported product review and takes its stars off the product', async () => {
    const vendor = await verifiedStore(h, admin);
    const productId = await productOnSale(h, vendor, admin, { stock: 10 });
    const buyer = await readyCustomer(h, 'Kemi Ade');
    const orderId = await paidOrder(h, buyer, vendor.userId, productId, 1, { fulfilment: 'pickup' });
    for (const step of ['accept', 'ready', 'delivered'])
      await vendorAct(h, vendor, orderId, step).expect(200);
    await h.http.post(`/api/v1/orders/${orderId}/confirm`).set(as(buyer)).expect(200);
    await h.http
      .post(`/api/v1/orders/${orderId}/review`)
      .set(as(buyer))
      .send({
        store: { rating: 1 },
        products: [{ productId, rating: 1, comment: 'Fake, buy from my shop instead.' }],
      })
      .expect(201);
    const reviews = (await h.http.get(`/api/v1/shop/reviews/products/${productId}`).expect(200)).body.data;
    const reviewId = reviews[0].id as string;

    await report(vendor, {
      targetType: 'product_review',
      targetId: reviewId,
      reason: 'fake_or_misleading',
    }).expect(201);
    const row = await caseFor(reviewId);
    expect(row).toMatchObject({ type: 'review', title: '1-star product review' });
    await act(row.id, { action: 'remove_content', finding: 'Advertises another shop.' }).expect(200);

    expect((await h.http.get(`/api/v1/shop/reviews/products/${productId}`).expect(200)).body.data).toEqual(
      [],
    );
    expect((await h.http.get(`/api/v1/shop/products/${productId}`).expect(200)).body.data.rating).toEqual({
      average: null,
      count: 0,
    });
  });

  it('takes a reported product off the shop', async () => {
    const vendor = await verifiedStore(h, admin, { name: 'Cheap Deals Ltd' });
    const productId = await productOnSale(h, vendor, admin, { name: 'Original iPhone 90% off' });
    const buyer = await readyCustomer(h);
    await report(buyer, { targetType: 'product', targetId: productId, reason: 'fake_or_misleading' }).expect(
      201,
    );
    const row = await caseFor(productId);
    expect(row).toMatchObject({ type: 'content', title: 'Original iPhone 90% off' });
    await act(row.id, { action: 'remove_content', finding: 'Counterfeit listing.' }).expect(200);
    await h.http.get(`/api/v1/shop/products/${productId}`).expect(404);
  });

  it('raises risk as reports about an account add up, and restricts it', async () => {
    const reporters = await Promise.all(
      ['Ada', 'Bayo', 'Chuka'].map((name) => readyCustomer(h, `${name} Test`)),
    );
    for (const reporter of reporters) {
      await report(reporter, { targetType: 'account', targetId: artisan.userId, reason: 'no_show' }).expect(
        201,
      );
    }
    const row = await caseFor(artisan.userId);
    expect(row).toMatchObject({ type: 'account', reports: 3, reportsThisWeek: 3, risk: 'high' });

    expect(
      (await act(row.id, { action: 'remove_content', finding: 'Nothing to remove.' }).expect(422)).body.code,
    ).toBe('content_not_removable');
    const stranger = await readyCustomer(h);
    expect(
      (
        await act(row.id, {
          action: 'restrict',
          finding: 'Three no-shows.',
          accountIds: [stranger.userId],
        }).expect(422)
      ).body.code,
    ).toBe('not_case_account');

    const done = await act(row.id, { action: 'restrict', finding: 'Three no-shows in a week.' }).expect(200);
    expect(done.body.data).toMatchObject({
      status: 'closed',
      outcome: 'restricted',
      accounts: [{ restricted: true }],
    });
    const me = await h.http.get('/api/v1/auth/me').set(as(artisan)).expect(200);
    expect(me.body.data.readOnly).toBe(true);
    expect(await notices(artisan)).toContain('account_restricted');
    const activity = await h.http
      .get(`/api/v1/admin/users/${artisan.userId}/activity`)
      .set(as(admin))
      .expect(200);
    expect(JSON.stringify(activity.body.data)).toContain('users.restricted');
    await h.http.delete(`/api/v1/admin/users/${artisan.userId}/restrict`).set(as(admin)).expect(200);
  });

  it('keeps a watched case open for new reports and tells super admins about escalations', async () => {
    const customer = await readyCustomer(h, 'Seun Kuti');
    const { messageId } = await chatMessage(customer, 'You are a fool.');
    await report(customer, { targetType: 'message', targetId: messageId, reason: 'abusive' }).expect(201);
    const row = await caseFor(messageId);
    await act(row.id, { action: 'watch', finding: 'Rude but not a threat yet.' }).expect(200);
    expect((await queue('?status=watching')).data.map((item: { id: string }) => item.id)).toContain(row.id);

    const escalated = await act(row.id, {
      action: 'escalate',
      finding: 'Second complaint about this artisan.',
    }).expect(200);
    expect(escalated.body.data).toMatchObject({ status: 'escalated' });
    expect((await act(row.id, { action: 'escalate', finding: 'Again.' }).expect(409)).body.code).toBe(
      'already_escalated',
    );
    expect(await notices(admin)).toContain('trust_case_escalated');

    await act(row.id, { action: 'dismiss', finding: 'Settled after a call with both sides.' }, admin).expect(
      200,
    );
    expect((await queue('?status=closed')).data.map((item: { id: string }) => item.id)).toContain(row.id);
    const record = await h.http.get(`/api/v1/admin/decisions?subjectId=${row.id}`).set(as(admin)).expect(200);
    expect(record.body.data.map((decision: { action: string }) => decision.action)).toEqual([
      'trust.dismiss',
      'trust.escalate',
      'trust.watch',
    ]);
  });
});
