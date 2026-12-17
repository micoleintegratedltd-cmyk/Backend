import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, nextPhone, postProject, readyCustomer } from '../../helpers/marketplace.js';

describe('push notifications', () => {
  let h: Harness;
  let artisan: SignedInUser;
  let tokens = 0;

  beforeAll(async () => {
    h = createHarness();
    await h.reset();
    const admin = await signInAdmin(h);
    artisan = (
      await verifiedArtisan(
        h,
        { categorySlug: 'plumbing', fullName: 'Tunde Bakare', point: NEAR[0], phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  // Firebase tokens are long and opaque; these only need to be unique.
  const newToken = () => `fcm-token-${(tokens += 1)}-${'x'.repeat(140)}`;
  const register = (user: SignedInUser, token: string, platform = 'android') =>
    h.http.put('/api/v1/notifications/devices').set(bearer(user.accessToken)).send({ token, platform });
  const unregister = (user: SignedInUser, token: string) =>
    h.http.delete('/api/v1/notifications/devices').set(bearer(user.accessToken)).send({ token });
  // Chat pushes only; sending the project to the artisan pushes a job request too.
  const chatPushes = (token: string) =>
    h.push.to(token).filter((push) => push.data['type'] === 'new_message');
  const devicesOf = (user: SignedInUser) =>
    h.container.db.prisma.pushDevice.findMany({ where: { userId: user.userId } });
  const chat = async (name: string) => {
    const customer = await readyCustomer(h, name);
    const project = (await postProject(h, customer, { providerId: artisan.userId })).body.data;
    const opened = await h.http
      .post('/api/v1/conversations')
      .set(bearer(customer.accessToken))
      .send({ projectId: project.id, providerId: artisan.userId })
      .expect(200);
    const conversationId = opened.body.data.id as string;
    const message = (user: SignedInUser, body: string) =>
      h.http
        .post(`/api/v1/conversations/${conversationId}/messages`)
        .set(bearer(user.accessToken))
        .send({ body })
        .expect(201);
    return { customer, conversationId, message };
  };

  it('registers devices only for signed-in users, with a known platform', async () => {
    await h.http
      .put('/api/v1/notifications/devices')
      .send({ token: newToken(), platform: 'ios' })
      .expect(401);
    expect((await register(artisan, newToken(), 'fridge')).status).toBe(422);
    expect((await register(artisan, 'short', 'ios')).status).toBe(422);
    const config = await h.http.get('/api/v1/config').expect(200);
    expect(config.body.data).toMatchObject({ live: { path: '/api/v1/live' }, push: { enabled: true } });
  });

  it('pushes a new message to the other person, grouped by conversation, with the token kept encrypted', async () => {
    const token = newToken();
    await register(artisan, token).expect(204);
    await register(artisan, token).expect(204);
    const { customer, conversationId, message } = await chat('Folake Adeyemi');

    await message(customer, 'Please call 0803 123 4567 when you arrive');
    const pushes = chatPushes(token);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      title: 'New message from Folake',
      body: 'Please call [contact hidden] when you arrive',
      group: conversationId,
      data: { type: 'new_message', conversationId },
    });
    expect(pushes[0]!.data['notificationId']).toMatch(/^[0-9a-f-]{36}$/);

    const rows = await devicesOf(artisan);
    expect(rows).toHaveLength(1);
    const stored = Buffer.concat([Buffer.from(rows[0]!.tokenCipher), Buffer.from(rows[0]!.tokenHash)]);
    expect(stored.includes(Buffer.from('fcm-token'))).toBe(false);
  });

  it('forgets devices Firebase says are gone, and ones the app removes', async () => {
    const gone = newToken();
    const kept = newToken();
    const before = (await devicesOf(artisan)).length;
    await register(artisan, gone).expect(204);
    await register(artisan, kept, 'web').expect(204);
    h.push.dead.add(gone);
    const { customer, message } = await chat('Kemi Ade');

    await message(customer, 'Hello?');
    expect(chatPushes(kept)).toHaveLength(1);
    expect(await devicesOf(artisan)).toHaveLength(before + 1);

    // Removing someone else's token does nothing; removing your own stops the pushes.
    await unregister(customer, kept).expect(204);
    await message(customer, 'Still there?');
    expect(chatPushes(kept)).toHaveLength(2);
    await unregister(artisan, kept).expect(204);
    await message(customer, 'Hello again');
    expect(chatPushes(kept)).toHaveLength(2);
  });

  it('moves a token to whoever signs in on the device, and keeps ten devices per person', async () => {
    const shared = newToken();
    const { customer, message } = await chat('Bola Ige');
    await register(customer, shared, 'ios').expect(204);
    await register(artisan, shared, 'ios').expect(204);

    await message(artisan, 'I can come at 4.');
    expect(chatPushes(shared)).toHaveLength(0);
    await message(customer, '4 is fine.');
    expect(chatPushes(shared)).toHaveLength(1);

    for (let i = 0; i < 12; i += 1) {
      await register(customer, newToken()).expect(204);
      h.clock.advance(1);
    }
    expect(await devicesOf(customer)).toHaveLength(10);
  });

  it("follows the customer's in-app setting and quiet hours", async () => {
    const token = newToken();
    const { customer, message } = await chat('Ngozi Eze');
    await register(customer, token).expect(204);
    const settings = (body: Record<string, unknown>) =>
      h.http
        .put('/api/v1/customers/me/notifications')
        .set(bearer(customer.accessToken))
        .send({ inApp: true, email: false, sms: false, whatsapp: false, ...body })
        .expect(200);

    await message(artisan, 'On my way.');
    expect(chatPushes(token)).toHaveLength(1);
    await settings({ inApp: false });
    await message(artisan, 'Five minutes out.');
    expect(chatPushes(token)).toHaveLength(1);
    await settings({ quietHours: { enabled: true, from: '00:00', to: '23:59' } });
    await message(artisan, 'At the gate.');
    expect(chatPushes(token)).toHaveLength(1);
    await settings({});
    await message(artisan, 'Inside now.');
    expect(chatPushes(token)).toHaveLength(2);
  });

  it("drops a deleted account's devices", async () => {
    const leaving = await readyCustomer(h, 'Ife Ola');
    await register(leaving, newToken()).expect(204);
    await h.container.events.publish('identity.user_deleted', { userId: leaving.userId });
    expect(await devicesOf(leaving)).toHaveLength(0);
  });
});
