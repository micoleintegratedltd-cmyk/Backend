import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { connectLive } from '../../helpers/live.js';
import { postProject, readyCustomer } from '../../helpers/marketplace.js';

describe('support chat', () => {
  let h: Harness;
  let admin: SignedInUser;
  let customer: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    customer = await readyCustomer(h);
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const openSupport = async (user: SignedInUser) =>
    (await h.http.post('/api/v1/conversations/support').set(as(user)).expect(200)).body.data as {
      id: string;
      kind: string;
    };
  const send = (user: SignedInUser, id: string, body: string) =>
    h.http.post(`/api/v1/conversations/${id}/messages`).set(as(user)).send({ body });
  const desk = (path = '') => `/api/v1/admin/support/conversations${path}`;
  const queue = async (status = 'open') =>
    (await h.http.get(desk()).query({ status }).set(as(admin)).expect(200)).body.data as {
      id: string;
      unread: number;
      person: { id: string; fullName: string };
    }[];

  it('gives each person one support chat, shown as AskMico Support in their inbox', async () => {
    const first = await openSupport(customer);
    expect(first).toMatchObject({
      kind: 'support',
      title: 'AskMico Support',
      with: { id: null, name: 'AskMico Support' },
    });
    expect((await openSupport(customer)).id).toBe(first.id);
    const { artisan } = await verifiedArtisan(h, {}, admin);
    expect((await openSupport(artisan)).id).not.toBe(first.id);
  });

  it('lets the team read and answer from the desk, keeping contact details, and the person sees who answered', async () => {
    const { id } = await openSupport(customer);
    const sent = await send(customer, id, 'My refund has not arrived. Call me on 0803 123 4567.').expect(201);
    expect(sent.body.data).toMatchObject({
      contactsHidden: false,
      body: expect.stringContaining('0803 123 4567'),
    });

    const [row] = await queue();
    expect(row).toMatchObject({ id, unread: 1, person: { id: customer.userId, fullName: 'Amaka Eze' } });
    const messages = (
      await h.http
        .get(desk(`/${id}/messages`))
        .set(as(admin))
        .expect(200)
    ).body.data;
    expect(messages[0].body).toContain('0803 123 4567');

    const reply = await h.http
      .post(desk(`/${id}/messages`))
      .set(as(admin))
      .send({ body: 'Checking it now.' })
      .expect(201);
    expect(reply.body.data).toMatchObject({ mine: true });
    const seen = (await h.http.get(`/api/v1/conversations/${id}/messages`).set(as(customer)).expect(200)).body
      .data;
    expect(seen[0]).toMatchObject({
      body: 'Checking it now.',
      mine: false,
      staff: { firstName: expect.any(String) },
    });
    expect(seen[1]).toMatchObject({ read: true });
    expect((await queue())[0]!.unread).toBe(0);

    const notices = (await h.http.get('/api/v1/notifications').set(as(customer)).expect(200)).body.data;
    expect(notices.some((n: { type: string }) => n.type === 'new_message')).toBe(true);
  });

  it('moves a chat to resolved, and back to open when the person writes again', async () => {
    const { id } = await openSupport(customer);
    await send(customer, id, 'How do I change my address?').expect(201);
    const resolved = await h.http
      .post(desk(`/${id}/resolve`))
      .set(as(admin))
      .expect(200);
    expect(resolved.body.data.resolvedAt).not.toBeNull();
    expect(await queue()).toEqual([]);
    expect((await queue('resolved')).map((c) => c.id)).toEqual([id]);

    await send(customer, id, 'One more question.').expect(201);
    expect((await queue()).map((c) => c.id)).toEqual([id]);
    await h.http
      .post(desk(`/${id}/resolve`))
      .set(as(admin))
      .expect(200);
    await h.http
      .post(desk(`/${id}/reopen`))
      .set(as(admin))
      .expect(200);
    expect((await queue()).map((c) => c.id)).toEqual([id]);
  });

  it('reaches every admin live, with a support unread count', async () => {
    const { id } = await openSupport(customer);
    const url = await h.liveUrl();
    const adminWs = await connectLive(url, admin.accessToken);
    const customerWs = await connectLive(url, customer.accessToken);
    expect(adminWs.ready?.data.unread).toMatchObject({ support: 0 });

    await send(customer, id, 'Hello?').expect(201);
    expect((await adminWs.next('message.new')).data.message).toMatchObject({ body: 'Hello?', mine: false });
    let unread = await adminWs.next('unread');
    while (unread.data.support !== 1) unread = await adminWs.next('unread');

    adminWs.send({ type: 'typing', conversationId: id });
    expect((await customerWs.next('typing')).data.userId).toBe(admin.userId);
    await h.http
      .post(desk(`/${id}/messages`))
      .set(as(admin))
      .send({ body: 'Hi, how can we help?' })
      .expect(201);
    let reply = await customerWs.next('message.new');
    while (reply.data.message.mine) reply = await customerWs.next('message.new');
    expect(reply.data.message.body).toBe('Hi, how can we help?');
    adminWs.close();
    customerWs.close();
  });

  it("keeps the desk to admins, and other people's support chats private", async () => {
    const { id } = await openSupport(customer);
    const other = await signUpVerified(h);
    await h.http.get(`/api/v1/conversations/${id}/messages`).set(as(other)).expect(404);
    await send(other, id, 'hi').expect(404);
    await h.http.get(desk()).set(as(customer)).expect(403);
    await h.http.get(desk()).expect(401);

    // A project chat can't be read, answered or resolved through the desk.
    const { artisan } = await verifiedArtisan(h, {}, admin);
    const project = (await postProject(h, customer, { providerId: artisan.userId })).body.data;
    const chat = (
      await h.http
        .post('/api/v1/conversations')
        .set(as(customer))
        .send({ projectId: project.id, providerId: artisan.userId })
        .expect(200)
    ).body.data.id;
    await h.http
      .get(desk(`/${chat}/messages`))
      .set(as(admin))
      .expect(404);
    await h.http
      .post(desk(`/${chat}/messages`))
      .set(as(admin))
      .send({ body: 'hi' })
      .expect(404);
    await h.http
      .post(desk(`/${chat}/resolve`))
      .set(as(admin))
      .expect(404);

    // An admin using the app as a customer can't answer support from there; that is what the desk is for.
    await h.http.put('/api/v1/auth/session/role').set(as(admin)).send({ role: 'customer' }).expect(200);
    await h.http.get(`/api/v1/conversations/${id}/messages`).set(as(admin)).expect(404);
  });
});
