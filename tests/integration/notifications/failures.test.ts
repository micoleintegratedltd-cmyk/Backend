import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signInAdminWith, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, nextPhone, postProject, readyCustomer } from '../../helpers/marketplace.js';
import type { JsonView } from '../../helpers/trust.js';

describe('failed notifications', () => {
  let h: Harness;
  let support: SignedInUser;
  let customer: SignedInUser;
  let chatId: string;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    await signInAdmin(h);
    support = await signInAdminWith(h, ['support']);
    customer = await readyCustomer(h, 'Amaka Eze');
    await settings({ email: true });
    chatId = (await h.http.post('/api/v1/conversations/support').set(as(customer)).expect(200)).body.data.id;
    await h.http
      .post(`/api/v1/conversations/${chatId}/messages`)
      .set(as(customer))
      .send({ body: 'Hello, I need help.' })
      .expect(201);
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const url = '/api/v1/admin/notifications/failures';
  const settings = (body: Record<string, unknown>) =>
    h.http
      .put('/api/v1/customers/me/notifications')
      .set(as(customer))
      .send({ inApp: true, email: false, sms: false, whatsapp: false, ...body })
      .expect(200);
  // A support reply the team also sends by email, which is a new_message notice with an email copy.
  const emailedReply = (body = 'We are looking into it.') =>
    h.http
      .post(`/api/v1/admin/support/conversations/${chatId}/messages`)
      .set(as(support))
      .send({ body, alsoEmail: true })
      .expect(201);
  const groups = async () => (await h.http.get(url).set(as(support)).expect(200)).body.data as JsonView[];
  const retry = async (type: string, channel: string) =>
    (await h.http.post(`${url}/retry`).set(as(support)).send({ type, channel }).expect(200)).body
      .data as JsonView;
  const rows = () => h.container.db.prisma.deliveryFailure.findMany({ orderBy: { createdAt: 'asc' } });
  const emailOf = async (user: SignedInUser) => (await h.container.identity.api.getUser(user.userId))!.email;

  it('records copies the provider refused, but not copies left out on purpose', async () => {
    const ops = await signInAdminWith(h, ['operations']);
    h.mailer.fail();
    await emailedReply();
    // Email is off for this person now, so nothing is tried and nothing fails.
    await settings({ email: false });
    await emailedReply('Still checking.');

    const list = await groups();
    expect(list).toEqual([
      {
        type: 'new_message',
        channel: 'email',
        count: 1,
        firstAt: expect.any(String),
        lastAt: expect.any(String),
        lastError: 'Resend rejected the email: validation_error bad address [email]',
      },
    ]);
    expect((await rows())[0]).toMatchObject({ userId: customer.userId, status: 'failed', attempts: 1 });

    await h.http.get(url).set(as(ops)).expect(403);
    await h.http.get(url).set(as(customer)).expect(403);
  });

  it('retries a group: sent copies leave the list and refused ones stay with another attempt', async () => {
    h.mailer.fail();
    await emailedReply();
    expect(await retry('new_message', 'email')).toEqual({ sent: 0, failed: 1, skipped: 0, waiting: 1 });
    expect((await rows())[0]).toMatchObject({ status: 'failed', attempts: 2 });

    h.mailer.recover();
    expect(await retry('new_message', 'email')).toEqual({ sent: 1, failed: 0, skipped: 0, waiting: 0 });
    expect((await rows())[0]).toMatchObject({ status: 'sent', attempts: 3 });
    const sent = h.mailer.to(await emailOf(customer)).filter((mail) => mail.tag === 'new_message');
    expect(sent).toHaveLength(1);
    expect(await groups()).toEqual([]);
    expect(await retry('new_message', 'email')).toEqual({ sent: 0, failed: 0, skipped: 0, waiting: 0 });
  });

  it('dismisses a whole group', async () => {
    h.mailer.fail();
    await emailedReply();
    await emailedReply('One more thing.');
    const dismissed = await h.http
      .post(`${url}/dismiss`)
      .set(as(support))
      .send({ type: 'new_message', channel: 'email' })
      .expect(200);
    expect(dismissed.body.data).toEqual({ dismissed: 2 });
    expect(await groups()).toEqual([]);
    expect((await rows()).map((row) => row.status)).toEqual(['dismissed', 'dismissed']);
    const bad = await h.http
      .post(`${url}/dismiss`)
      .set(as(support))
      .send({ type: 'new_message', channel: 'fax' });
    expect(bad.body.code).toBe('validation_failed');
  });

  it('records a push only when every device refused it, and skips people with no devices on retry', async () => {
    const token = (name: string) => `fcm-${name}-${'x'.repeat(140)}`;
    for (const name of ['phone', 'laptop']) {
      await h.http
        .put('/api/v1/notifications/devices')
        .set(as(customer))
        .send({ token: token(name), platform: 'android' })
        .expect(204);
    }
    h.push.broken.add(token('phone'));
    await emailedReply();
    expect(await rows()).toEqual([]);

    h.push.broken.add(token('laptop'));
    await emailedReply('Update: almost done.');
    expect((await groups()).map((group) => [group.type, group.channel, group.lastError] as string[])).toEqual(
      [['new_message', 'push', 'Firebase is unavailable']],
    );
    expect(await retry('new_message', 'push')).toMatchObject({ failed: 1, waiting: 1 });

    for (const name of ['phone', 'laptop']) {
      await h.http
        .delete('/api/v1/notifications/devices')
        .set(as(customer))
        .send({ token: token(name) })
        .expect(204);
    }
    expect(await retry('new_message', 'push')).toEqual({ sent: 0, failed: 0, skipped: 1, waiting: 0 });
  });

  it('retries a refused SMS once the provider takes texts again', async () => {
    const admin = await signInAdmin(h);
    const phone = nextPhone();
    const { artisan } = await verifiedArtisan(
      h,
      { categorySlug: 'plumbing', fullName: 'Tunde Bakare', point: NEAR[0], phone },
      admin,
    );
    h.sms.fail();
    await postProject(h, customer, { providerId: artisan.userId });
    const [group] = (await groups()).filter((row) => row.channel === 'sms');
    expect(group).toMatchObject({ type: 'new_request', count: 1 });

    h.sms.clear();
    expect(await retry('new_request', 'sms')).toEqual({ sent: 1, failed: 0, skipped: 0, waiting: 0 });
    expect(h.sms.sent.map((message) => message.body)).toEqual([expect.stringContaining('New job request')]);
  });
});
