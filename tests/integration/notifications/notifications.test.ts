import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, signInAdmin, type SignedInUser } from '../../helpers/identity.js';
import { act, openJob, paidJob, quoteBody } from '../../helpers/jobs.js';
import { NEAR, nextPhone, readyCustomer } from '../../helpers/marketplace.js';

describe('notifications', () => {
  let h: Harness;
  let artisan: SignedInUser;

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

  const list = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/notifications').set(bearer(user.accessToken)).expect(200)).body as {
      data: {
        id: string;
        type: string;
        title: string;
        body: string;
        read: boolean;
        data: Record<string, unknown>;
      }[];
      unread: number;
    };
  const phoneOf = async (user: SignedInUser) => (await h.container.identity.api.getUser(user.userId))!.phone!;
  const smsTo = async (user: SignedInUser) => {
    const phone = await phoneOf(user);
    return h.sms.sent.filter((message) => message.to === phone).map((message) => message.body);
  };

  it('tells each side what happened, in the app, by email and by SMS', async () => {
    const customer = await readyCustomer(h, 'Folake Adeyemi');
    const { jobId } = await paidJob(h, customer, artisan);

    const theirs = await list(artisan);
    // The oldest is the notice that their application was approved.
    expect(theirs.data.map((item) => item.type)).toEqual([
      'payment_received',
      'quote_accepted',
      'new_request',
      'verification_approved',
    ]);
    expect(theirs.data[1]).toMatchObject({
      title: 'Your quote was accepted',
      body: 'Folake accepted your quote of ₦30,000 for "Fix leaking kitchen sink".',
      data: { jobId },
      read: false,
    });
    expect(theirs.unread).toBe(4);
    expect(await smsTo(artisan)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('New job request'),
        expect.stringContaining('Your quote was accepted'),
      ]),
    );
    expect(h.mailer.sent.some((mail) => mail.tag === 'quote_accepted')).toBe(true);

    const mine = await list(customer);
    expect(mine.data.map((item) => item.type)).toEqual(['payment_received', 'quote_sent', 'job_opened']);
    expect(mine.data[1]!.body).toBe('Tunde quoted ₦30,000 for "Fix leaking kitchen sink".');

    await h.http
      .post(`/api/v1/notifications/${mine.data[0]!.id}/read`)
      .set(bearer(customer.accessToken))
      .expect(204);
    expect((await list(customer)).unread).toBe(2);
    await h.http.post('/api/v1/notifications/read-all').set(bearer(customer.accessToken)).expect(200);
    const count = await h.http
      .get('/api/v1/notifications/unread-count')
      .set(bearer(customer.accessToken))
      .expect(200);
    expect(count.body.data.unread).toBe(0);
  });

  it("follows the customer's channel settings and quiet hours", async () => {
    const customer = await readyCustomer(h);
    const settings = (body: Record<string, unknown>) =>
      h.http
        .put('/api/v1/customers/me/notifications')
        .set(bearer(customer.accessToken))
        .send({ inApp: true, email: true, sms: false, whatsapp: false, ...body })
        .expect(200);
    await settings({});

    const { job } = await openJob(h, customer, artisan);
    const user = (await h.container.identity.api.getUser(customer.userId))!;
    const smsBefore = (await smsTo(customer)).length;
    await act(h, artisan, job.id, '/quotes', quoteBody(h)).expect(201);
    expect(h.mailer.to(user.email).filter((mail) => mail.tag === 'quote_sent')).toHaveLength(1);
    expect(await smsTo(customer)).toHaveLength(smsBefore);

    // Quiet hours all day long: nothing goes out, but it still shows in the app.
    await settings({ sms: true, quietHours: { enabled: true, from: '00:00', to: '23:59' } });
    await act(h, artisan, job.id, '/quotes', quoteBody(h, { note: 'Updated after your call.' })).expect(201);
    expect(h.mailer.to(user.email).filter((mail) => mail.tag === 'quote_sent')).toHaveLength(1);
    expect(await smsTo(customer)).toHaveLength(smsBefore);
    const inApp = (await list(customer)).data.filter((item) => item.type === 'quote_sent');
    expect(inApp).toHaveLength(2);
  });

  it('lets the other side know about new messages, in the app only', async () => {
    const customer = await readyCustomer(h);
    const { project } = await openJob(h, customer, artisan);
    const conversation = await h.http
      .post('/api/v1/conversations')
      .set(bearer(artisan.accessToken))
      .send({ projectId: project.id })
      .expect(200);
    const smsBefore = (await smsTo(customer)).length;
    await h.http
      .post(`/api/v1/conversations/${conversation.body.data.id}/messages`)
      .set(bearer(artisan.accessToken))
      .send({ body: 'I can come at 10am.' })
      .expect(201);
    expect((await list(customer)).data[0]).toMatchObject({
      type: 'new_message',
      title: 'New message from Tunde',
      body: 'I can come at 10am.',
      data: { conversationId: conversation.body.data.id },
    });
    expect(await smsTo(customer)).toHaveLength(smsBefore);
  });
});
