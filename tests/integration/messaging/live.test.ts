import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { connectLive, type LiveClient } from '../../helpers/live.js';
import { NEAR, nextPhone, postProject, readyCustomer } from '../../helpers/marketplace.js';

describe('live chat over the WebSocket', () => {
  let h: Harness;
  let url: string;
  let artisan: SignedInUser;
  let outsider: SignedInUser;
  const open: LiveClient[] = [];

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
    outsider = (
      await verifiedArtisan(
        h,
        { categorySlug: 'carpentry', fullName: 'Ada Obi', point: NEAR[1], phone: nextPhone() },
        admin,
      )
    ).artisan;
    url = await h.liveUrl();
  });
  afterAll(async () => {
    for (const client of open) client.close();
    await h.close();
  });

  const connect = async (token: string | null, headers?: Record<string, string>, to = url) => {
    const client = await connectLive(to, token, headers);
    open.push(client);
    return client;
  };
  const send = (user: SignedInUser, conversationId: string, body: string) =>
    h.http
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set(bearer(user.accessToken))
      .send({ body })
      .expect(201);
  // A new customer with a project sent to the artisan, and their conversation.
  const chat = async (name = 'Folake Adeyemi') => {
    const customer = await readyCustomer(h, name);
    const project = (await postProject(h, customer, { providerId: artisan.userId })).body.data;
    const opened = await h.http
      .post('/api/v1/conversations')
      .set(bearer(customer.accessToken))
      .send({ projectId: project.id, providerId: artisan.userId })
      .expect(200);
    return { customer, conversationId: opened.body.data.id as string };
  };

  it('turns away connections without a valid token, from other sites, or on other paths', async () => {
    const silent = await connect(null);
    expect((await silent.closed).code).toBe(4008);

    const forged = await connect(null);
    forged.send({ type: 'auth', token: 'acc_not-a-real-token' });
    expect(await forged.closed).toMatchObject({ code: 4001 });

    const early = await connect(null);
    early.send({ type: 'ping' });
    expect((await early.closed).code).toBe(4001);

    await expect(connect(null, { Origin: 'https://evil.example' })).rejects.toThrow('HTTP 403');
    await expect(connect(null, {}, url.replace('/api/v1/live', '/api/v1/other'))).rejects.toThrow('HTTP 404');
    const fromApp = await connect(artisan.accessToken, { Origin: 'http://localhost:3000' });
    expect(fromApp.ready?.data).toMatchObject({ userId: artisan.userId });
    fromApp.send({ type: 'ping' });
    await fromApp.next('pong');
  });

  it('delivers a new message to both people, each with their own view, and updates unread counts', async () => {
    const { customer, conversationId } = await chat();
    const phone = await connect(customer.accessToken);
    const laptop = await connect(customer.accessToken);
    const artisanApp = await connect(artisan.accessToken);
    const before = artisanApp.ready!.data.unread as { messages: number; notifications: number };

    const sent = await send(customer, conversationId, 'Can you come at 5? Call me on 0803 123 4567');

    const received = await artisanApp.next('message.new');
    expect(received.data).toMatchObject({
      conversationId,
      message: {
        id: sent.body.data.id,
        mine: false,
        read: null,
        contactsHidden: true,
        body: 'Can you come at 5? Call me on [contact hidden]',
      },
    });
    // Exactly what the app would get by polling.
    const polled = await h.http
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set(bearer(artisan.accessToken))
      .expect(200);
    expect(JSON.parse(JSON.stringify(received.data.message))).toEqual(polled.body.data[0]);

    // The customer's other devices see it as theirs.
    for (const device of [phone, laptop]) {
      expect((await device.next('message.new')).data.message).toMatchObject({ mine: true, read: false });
    }
    expect((await artisanApp.next('unread')).data.messages).toBe(before.messages + 1);
    const notified = await artisanApp.next('notification.new');
    expect(notified.data).toMatchObject({
      type: 'new_message',
      title: 'New message from Folake',
      data: { conversationId },
      read: false,
    });
    await phone.none('unread');

    // A fresh connection starts with the same counts.
    const later = await connect(artisan.accessToken);
    expect(later.ready?.data.unread).toMatchObject({ messages: before.messages + 1 });
  });

  it('shows read receipts live and brings the unread count back down', async () => {
    const { customer, conversationId } = await chat('Kemi Ade');
    const customerApp = await connect(customer.accessToken);
    const artisanApp = await connect(artisan.accessToken);
    const sent = await send(customer, conversationId, 'Are you free on Friday?');
    await artisanApp.next('message.new');
    // One count update for the message and one for its notification.
    const unread = (await artisanApp.next('unread')).data.messages as number;
    await artisanApp.next('notification.new');
    expect((await artisanApp.next('unread')).data.messages).toBe(unread);

    await h.http
      .post(`/api/v1/conversations/${conversationId}/read`)
      .set(bearer(artisan.accessToken))
      .send({})
      .expect(204);
    expect((await customerApp.next('message.read')).data).toEqual({
      conversationId,
      upTo: sent.body.data.id,
    });
    expect((await artisanApp.next('unread')).data.messages).toBe(unread - 1);

    await h.http.post('/api/v1/notifications/read-all').set(bearer(artisan.accessToken)).expect(200);
    expect((await artisanApp.next('unread')).data.notifications).toBe(0);
  });

  it('shows typing only to the other person, at most every two seconds, and checks every frame', async () => {
    const { customer, conversationId } = await chat('Bola Ige');
    const phone = await connect(customer.accessToken);
    const laptop = await connect(customer.accessToken);
    const artisanApp = await connect(artisan.accessToken);
    const stranger = await connect(outsider.accessToken);

    phone.send({ type: 'typing', conversationId });
    expect((await artisanApp.next('typing')).data).toEqual({ conversationId, userId: customer.userId });
    phone.send({ type: 'typing', conversationId });
    await artisanApp.none('typing');
    await laptop.none('typing');

    h.clock.advance(3);
    phone.send({ type: 'typing', conversationId });
    await artisanApp.next('typing');

    stranger.send({ type: 'typing', conversationId });
    expect((await stranger.next('error')).data.code).toBe('not_found');
    await artisanApp.none('typing');

    stranger.send({ type: 'typing', conversationId: 'nope' });
    expect((await stranger.next('error')).data.code).toBe('validation_failed');
    stranger.send({ type: 'shout' });
    expect((await stranger.next('error')).data.code).toBe('unknown_type');
    stranger.socket.send('not json');
    expect((await stranger.next('error')).data.code).toBe('bad_frame');
  });

  it('closes the connection when the session ends, and only takes a fresh token for the same person', async () => {
    const leaving = await readyCustomer(h, 'Ngozi Eze');
    const app = await connect(leaving.accessToken);
    await h.http.post('/api/v1/auth/logout').set(bearer(leaving.accessToken)).expect(204);
    expect(await app.closed).toMatchObject({ code: 4001 });

    const staying = await readyCustomer(h, 'Ife Ola');
    const second = await connect(staying.accessToken);
    second.send({ type: 'auth', token: staying.accessToken });
    second.send({ type: 'ping' });
    await second.next('pong');
    second.send({ type: 'auth', token: artisan.accessToken });
    expect((await second.closed).code).toBe(4001);
  });

  it('reaches people connected to a different server, through Postgres', async () => {
    const other = createHarness();
    try {
      const { customer, conversationId } = await chat('Tola Bello');
      const artisanOnOther = await connect(artisan.accessToken, undefined, await other.liveUrl());
      await send(customer, conversationId, 'Hello from the first server');
      expect((await artisanOnOther.next('message.new')).data.message).toMatchObject({
        body: 'Hello from the first server',
        mine: false,
      });
    } finally {
      await other.close();
    }
  });

  it('tells apps to catch up when the server loses its Postgres listener, then carries on', async () => {
    const { customer, conversationId } = await chat('Uche Obi');
    const artisanApp = await connect(artisan.accessToken);
    await h.container.db.prisma.$queryRaw`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE application_name = 'askmico-live' AND datname = current_database()`;
    await artisanApp.next('resync', 5000);

    await send(customer, conversationId, 'Still there?');
    expect((await artisanApp.next('message.new')).data.message.body).toBe('Still there?');
  });
});
