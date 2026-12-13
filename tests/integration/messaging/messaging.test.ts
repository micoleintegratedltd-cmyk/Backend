import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JPEG } from '../../doubles/in-memory-object-storage.js';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, nextPhone, postProject, readyCustomer } from '../../helpers/marketplace.js';

describe('messages between customers and artisans', () => {
  let h: Harness;
  let artisan: SignedInUser;
  let other: SignedInUser;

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
    other = (
      await verifiedArtisan(
        h,
        { categorySlug: 'carpentry', fullName: 'Ada Obi', point: NEAR[1], phone: nextPhone() },
        admin,
      )
    ).artisan;
  });
  afterAll(() => h.close());

  const send = (user: SignedInUser, conversationId: string, body: Record<string, unknown>) =>
    h.http.post(`/api/v1/conversations/${conversationId}/messages`).set(bearer(user.accessToken)).send(body);
  const page = (user: SignedInUser, conversationId: string, query = '') =>
    h.http
      .get(`/api/v1/conversations/${conversationId}/messages${query}`)
      .set(bearer(user.accessToken))
      .expect(200);

  it('lets both sides chat about a request, hides phone numbers and tracks reads', async () => {
    const customer = await readyCustomer(h, 'Folake Adeyemi');
    const project = (await postProject(h, customer, { providerId: artisan.userId })).body.data;

    const opened = await h.http
      .post('/api/v1/conversations')
      .set(bearer(customer.accessToken))
      .send({ projectId: project.id, providerId: artisan.userId })
      .expect(200);
    const id = opened.body.data.id as string;
    expect(opened.body.data).toMatchObject({
      title: project.title,
      with: { name: 'Tunde Bakare' },
      unread: 0,
    });

    // The artisan opening the same project lands in the same conversation.
    const same = await h.http
      .post('/api/v1/conversations')
      .set(bearer(artisan.accessToken))
      .send({ projectId: project.id })
      .expect(200);
    expect(same.body.data).toMatchObject({ id, with: { name: 'Folake A****' } });

    const first = await send(customer, id, {
      body: 'Hi, can you come tomorrow? Call me on 0803 123 4567',
    }).expect(201);
    expect(first.body.data).toMatchObject({
      mine: true,
      body: 'Hi, can you come tomorrow? Call me on [contact hidden]',
      contactsHidden: true,
      read: false,
    });

    const ticket = await h.http
      .post('/api/v1/conversations/uploads')
      .set(bearer(artisan.accessToken))
      .send({ contentType: 'image/jpeg', size: JPEG.length })
      .expect(201);
    h.storage.put(ticket.body.data.key, JPEG, 'image/jpeg');
    await send(artisan, id, { body: 'Yes, morning works.' }).expect(201);
    await send(artisan, id, { attachmentKey: ticket.body.data.key }).expect(201);
    await send(artisan, id, {}).expect(422);

    const inbox = await h.http.get('/api/v1/conversations').set(bearer(customer.accessToken)).expect(200);
    expect(inbox.body.data[0]).toMatchObject({
      id,
      unread: 2,
      lastMessage: { preview: 'Attachment', mine: false },
    });

    const messages = await page(customer, id);
    expect(messages.body.data.map((m: { body: string | null }) => m.body)).toEqual([
      null,
      'Yes, morning works.',
      'Hi, can you come tomorrow? Call me on [contact hidden]',
    ]);
    expect(messages.body.data[0].attachment).toMatchObject({
      contentType: 'image/jpeg',
      url: expect.any(String),
    });

    // The artisan has read the customer's message by replying; the customer reads theirs now.
    expect((await page(customer, id)).body.data[2].read).toBe(true);
    await h.http
      .post(`/api/v1/conversations/${id}/read`)
      .set(bearer(customer.accessToken))
      .send({})
      .expect(204);
    const after = await h.http.get('/api/v1/conversations').set(bearer(customer.accessToken)).expect(200);
    expect(after.body.data[0].unread).toBe(0);
    expect((await page(artisan, id)).body.data[0]).toMatchObject({ mine: true, read: true });

    // Paging: older messages before a cursor, newer ones after it.
    const newest = messages.body.data[0].id as string;
    const oldest = messages.body.data[2].id as string;
    expect((await page(customer, id, `?before=${newest}&limit=1`)).body.data).toHaveLength(1);
    expect((await page(customer, id, `?after=${oldest}`)).body.data.map((m: { id: string }) => m.id)).toEqual(
      [newest, messages.body.data[1].id],
    );

    // Stored text is encrypted.
    const row = await h.container.db.prisma.message.findFirstOrThrow({
      where: { conversationId: id, senderId: customer.userId },
    });
    expect(Buffer.from(row.bodyCipher!).toString('utf8')).not.toContain('tomorrow');
  });

  it('only lets people talk about projects that were sent to the artisan', async () => {
    const customer = await readyCustomer(h);
    const project = (
      await postProject(h, customer, { providerId: artisan.userId, title: 'Fix the bathroom tap' })
    ).body.data;
    const res = await h.http
      .post('/api/v1/conversations')
      .set(bearer(customer.accessToken))
      .send({ projectId: project.id, providerId: other.userId });
    expect(res.body.code).toBe('cannot_message');
    await h.http
      .post('/api/v1/conversations')
      .set(bearer(other.accessToken))
      .send({ projectId: project.id })
      .expect(403);

    // Once the artisan declines, the chat closes, and outsiders can't read it.
    const id = (
      await h.http
        .post('/api/v1/conversations')
        .set(bearer(customer.accessToken))
        .send({ projectId: project.id, providerId: artisan.userId })
        .expect(200)
    ).body.data.id as string;
    const stranger = await readyCustomer(h);
    await h.http.get(`/api/v1/conversations/${id}/messages`).set(bearer(stranger.accessToken)).expect(404);
    const inbox = await h.http
      .get('/api/v1/artisans/me/requests')
      .set(bearer(artisan.accessToken))
      .expect(200);
    const request = inbox.body.data.find((item: { title: string }) => item.title === project.title);
    await h.http
      .post(`/api/v1/artisans/me/requests/${request.id}/decline`)
      .set(bearer(artisan.accessToken))
      .send({ reason: 'fully_booked' })
      .expect(200);
    expect((await send(customer, id, { body: 'Are you still coming?' })).body.code).toBe(
      'conversation_closed',
    );
  });
});
