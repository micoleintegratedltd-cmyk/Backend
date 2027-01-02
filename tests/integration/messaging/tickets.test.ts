import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import {
  bearer,
  refreshSession,
  signInAdmin,
  signInAdminWith,
  type SignedInUser,
} from '../../helpers/identity.js';
import { openJob } from '../../helpers/jobs.js';
import { readyCustomer } from '../../helpers/marketplace.js';
import type { JsonView } from '../../helpers/trust.js';

const HOUR = 3600 * 1000;

describe('support tickets', () => {
  let h: Harness;
  let admin: SignedInUser;
  let support: SignedInUser;
  let customer: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    support = await signInAdminWith(h, ['support']);
    customer = await readyCustomer(h, 'Amaka Eze');
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const openSupport = async (user: SignedInUser, body: Record<string, unknown> = {}) =>
    (await h.http.post('/api/v1/conversations/support').set(as(user)).send(body).expect(200)).body
      .data as JsonView;
  const write = (user: SignedInUser, id: string, body: string) =>
    h.http.post(`/api/v1/conversations/${id}/messages`).set(as(user)).send({ body }).expect(201);
  const reply = (id: string, body: string, alsoEmail?: boolean) =>
    h.http
      .post(`/api/v1/admin/support/conversations/${id}/messages`)
      .set(as(support))
      .send({ body, alsoEmail })
      .expect(201);
  const tickets = async (query: Record<string, string> = {}, user = support) =>
    (await h.http.get('/api/v1/admin/support/tickets').query(query).set(as(user)).expect(200)).body
      .data as JsonView[];
  const ticket = async (id: string) =>
    (await h.http.get(`/api/v1/admin/support/tickets/${id}`).set(as(support)).expect(200)).body
      .data as JsonView;
  const hoursFromNow = (hours: number) => new Date(h.clock.now().getTime() + hours * HOUR).toISOString();
  // Moves the clock on and signs everyone back in, since access tokens run out.
  const later = async (hours: number) => {
    h.clock.advance(hours * 3600);
    for (const user of [admin, support, customer]) await refreshSession(h, user);
  };

  it('opens a ticket when the person writes, waits on the team, and closes when the chat is sorted', async () => {
    const chat = await openSupport(customer);
    expect(chat.ticket).toBeNull();

    await write(customer, chat.id, 'My refund has not arrived.');
    const [first] = await tickets();
    expect(first).toMatchObject({
      reference: expect.stringMatching(/^ST-\d{6}$/),
      subject: 'Support request',
      conversationId: chat.id,
      from: { id: customer.userId, name: 'Amaka Eze' },
      priority: 'normal',
      status: 'open',
      owner: null,
      replyBy: hoursFromNow(24),
      late: false,
      unread: 1,
    });

    await later(25);
    expect((await ticket(first!.id)).late).toBe(true);
    await reply(chat.id, 'Checking it now.');
    expect(await ticket(first!.id)).toMatchObject({ status: 'waiting', replyBy: null, late: false });

    await write(customer, chat.id, 'Any news?');
    expect(await ticket(first!.id)).toMatchObject({ status: 'open', replyBy: hoursFromNow(24) });

    await h.http.post(`/api/v1/admin/support/conversations/${chat.id}/resolve`).set(as(support)).expect(200);
    expect(await tickets()).toEqual([]);
    expect((await tickets({ status: 'closed' })).map((row) => row.id as string)).toEqual([first!.id]);

    // Writing after it was sorted starts a new ticket that remembers the last one.
    h.clock.advance(60);
    await write(customer, chat.id, 'It came, but the amount is short.');
    const [second] = await tickets();
    expect(second!.id).not.toBe(first!.id);
    expect(second!.reference).not.toBe(first!.reference);
    expect((await ticket(second!.id)).person).toMatchObject({
      id: customer.userId,
      lastTicket: { id: first!.id, reference: first!.reference },
    });
  });

  it('reopens the last ticket when the team reopens the chat', async () => {
    const chat = await openSupport(customer);
    await write(customer, chat.id, 'How do I change my address?');
    const [row] = await tickets();
    const resolve = (action: string) =>
      h.http.post(`/api/v1/admin/support/conversations/${chat.id}/${action}`).set(as(support)).expect(200);
    await resolve('resolve');
    await later(1);
    await resolve('reopen');
    expect(await ticket(row!.id)).toMatchObject({
      status: 'open',
      closedAt: null,
      replyBy: hoursFromNow(24),
    });
  });

  it('lets the person start a ticket with a subject and their own booking', async () => {
    const { artisan } = await verifiedArtisan(h, {}, admin);
    const { job } = await openJob(h, customer, artisan);
    const chat = await openSupport(customer, { subject: 'The plumber did not come', jobId: job.id });
    expect(chat.ticket).toMatchObject({
      reference: expect.stringMatching(/^ST-/),
      subject: 'The plumber did not come',
      status: 'open',
      jobId: job.id,
      orderId: null,
    });
    const details = await ticket(chat.ticket.id);
    expect(details.booking).toMatchObject({ id: job.id, title: job.title });
    expect(details.replyBy).toBeNull();

    // Opening again with nothing new keeps the same ticket.
    expect((await openSupport(customer)).ticket.id).toBe(chat.ticket.id);

    const other = await readyCustomer(h);
    const refused = await h.http.post('/api/v1/conversations/support').set(as(other)).send({ jobId: job.id });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('link_not_yours');
    const unknownOrder = await h.http
      .post('/api/v1/conversations/support')
      .set(as(other))
      .send({ orderId: crypto.randomUUID() });
    expect(unknownOrder.body.code).toBe('link_not_yours');
    const both = await h.http
      .post('/api/v1/conversations/support')
      .set(as(other))
      .send({ jobId: job.id, orderId: crypto.randomUUID() });
    expect(both.body.code).toBe('validation_failed');
  });

  it('sets the priority, subject and owner, and lists by owner and priority', async () => {
    const ops = await signInAdminWith(h, ['operations']);
    const chat = await openSupport(customer);
    await write(customer, chat.id, 'I was charged twice.');
    const [row] = await tickets();
    const change = (body: Record<string, unknown>) =>
      h.http.patch(`/api/v1/admin/support/tickets/${row!.id}`).set(as(support)).send(body);
    const owner = (ownerId: string | null) =>
      h.http.put(`/api/v1/admin/support/tickets/${row!.id}/owner`).set(as(support)).send({ ownerId });

    const changed = (await change({ priority: 'high', subject: 'Charged twice' }).expect(200)).body.data;
    expect(changed).toMatchObject({ priority: 'high', subject: 'Charged twice', replyBy: hoursFromNow(8) });
    expect((await change({}).expect(422)).body.code).toBe('validation_failed');

    expect((await owner(ops.userId).expect(422)).body.code).toBe('not_support_admin');
    expect((await owner(support.userId).expect(200)).body.data.owner).toMatchObject({ id: support.userId });

    expect(await tickets({ owner: 'me' })).toHaveLength(1);
    expect(await tickets({ owner: 'me' }, admin)).toHaveLength(0);
    expect(await tickets({ owner: 'unassigned' })).toHaveLength(0);
    expect(await tickets({ priority: 'high' })).toHaveLength(1);
    expect(await tickets({ priority: 'low' })).toHaveLength(0);
    const counts = await h.http.get('/api/v1/admin/support/tickets/counts').set(as(support)).expect(200);
    expect(counts.body.data).toEqual({ open: 1, waiting: 0, mine: 1, unassigned: 0 });

    expect((await owner(null).expect(200)).body.data.owner).toBeNull();
    await h.http.get('/api/v1/admin/support/tickets').set(as(ops)).expect(403);
    await h.http.get('/api/v1/admin/support/tickets').set(as(customer)).expect(403);
  });

  it('escalates a ticket once, making it urgent and telling the super admins', async () => {
    const chat = await openSupport(customer);
    await write(customer, chat.id, 'Someone is using my account.');
    const [row] = await tickets();
    const escalate = () =>
      h.http
        .post(`/api/v1/admin/support/tickets/${row!.id}/escalate`)
        .set(as(support))
        .send({ reason: 'Possible account takeover' });

    const escalated = (await escalate().expect(200)).body.data;
    expect(escalated).toMatchObject({
      priority: 'urgent',
      escalated: true,
      escalation: { reason: 'Possible account takeover' },
      replyBy: hoursFromNow(2),
    });
    expect((await escalate().expect(409)).body.code).toBe('ticket_already_escalated');

    const noticesOf = async (user: SignedInUser) =>
      (await h.http.get('/api/v1/notifications').set(as(user)).expect(200)).body.data as JsonView[];
    const notice = (await noticesOf(admin)).find((item) => item.type === 'support_ticket_escalated');
    expect(notice).toMatchObject({
      title: 'Support ticket escalated',
      body: expect.stringContaining(row!.reference),
      data: { ticketId: row!.id },
    });
    expect((await noticesOf(support)).some((item) => item.type === 'support_ticket_escalated')).toBe(false);
  });

  it('emails the reply in full only when the team asks for it', async () => {
    await h.http
      .put('/api/v1/customers/me/notifications')
      .set(as(customer))
      .send({ inApp: true, email: true, sms: false, whatsapp: false })
      .expect(200);
    const chat = await openSupport(customer);
    await write(customer, chat.id, 'How do refunds work?');
    const email = (await h.container.identity.api.getUser(customer.userId))!.email;
    const emailed = () => h.mailer.to(email).filter((mail) => mail.tag === 'new_message');

    const answer =
      `Refunds go back to the card you paid with. ${'Here is what happens next. '.repeat(12)}`.trim();
    await reply(chat.id, 'Let me check.');
    expect(emailed()).toHaveLength(0);
    await reply(chat.id, answer, true);
    expect(emailed()).toHaveLength(1);
    expect(emailed()[0]!.text).toContain(answer);
  });
});
