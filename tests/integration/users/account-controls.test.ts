import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';
import { NEAR, nextPhone } from '../../helpers/marketplace.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('admin account controls', () => {
  let h: Harness;
  let admin: SignedInUser;
  let person: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    admin = await signInAdmin(h);
    person = await signUpVerified(h, { fullName: 'Tunde Bello' });
  });
  afterAll(() => h.close());

  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    h.http[method](`/api/v1/admin/users${path}`).set(bearer(admin.accessToken));
  const login = (email: string) => h.http.post('/api/v1/auth/login').send({ email, password: PASSWORD });

  it('makes an account read-only without signing it out, and lifts it', async () => {
    const as = bearer(person.accessToken);
    await asAdmin('post', `/${person.userId}/restrict`).send({}).expect(422);
    const restricted = await asAdmin('post', `/${person.userId}/restrict`)
      .send({ reason: 'Asked a provider for payment outside AskMico.' })
      .expect(200);
    expect(restricted.body.data.restriction).toMatchObject({
      reason: 'Asked a provider for payment outside AskMico.',
      since: expect.any(String),
    });
    expect(
      (await asAdmin('post', `/${person.userId}/restrict`).send({ reason: 'Again please' })).body.code,
    ).toBe('already_restricted');

    // Still signed in and can look around, but can't post or start chats.
    expect((await h.http.get('/api/v1/auth/me').set(as).expect(200)).body.data.readOnly).toBe(true);
    await h.http.get('/api/v1/projects').set(as).expect(200);
    const blocked = await h.http.post('/api/v1/projects').set(as).send({}).expect(403);
    expect(blocked.body.code).toBe('account_restricted');
    await h.http.post('/api/v1/conversations').set(as).send({}).expect(403);

    const rows = (await asAdmin('get', '/list?restricted=true').expect(200)).body.data;
    expect(rows.map((row: { id: string }) => row.id)).toEqual([person.userId]);

    await asAdmin('delete', `/${person.userId}/restrict`).expect(200);
    expect((await asAdmin('delete', `/${person.userId}/restrict`)).body.code).toBe('not_restricted');
    // Back to normal: the request now reaches validation.
    await h.http.post('/api/v1/projects').set(as).send({}).expect(422);
    expect((await h.http.get('/api/v1/auth/me').set(as).expect(200)).body.data.readOnly).toBe(false);
  });

  it('stops a read-only provider from taking new work or quoting', async () => {
    const { artisan } = await verifiedArtisan(
      h,
      { categorySlug: 'plumbing', fullName: 'Emeka Obi', point: NEAR[0], phone: nextPhone() },
      admin,
    );
    await asAdmin('post', `/${artisan.userId}/restrict`)
      .send({ reason: 'Quality complaints under review.' })
      .expect(200);
    const as = bearer(artisan.accessToken);
    const someId = '01a2c8d6-29bb-72f1-875e-239e387ef92c';
    expect((await h.http.post('/api/v1/jobs').set(as).send({ requestId: someId })).body.code).toBe(
      'account_restricted',
    );
    expect((await h.http.post(`/api/v1/jobs/${someId}/quotes`).set(as).send({})).body.code).toBe(
      'account_restricted',
    );
    // Seeing their own work still works.
    await h.http.get('/api/v1/artisans/me/requests').set(as).expect(200);
  });

  it('suspends for a number of days and lifts it by itself', async () => {
    await asAdmin('post', `/${person.userId}/suspend`)
      .send({ reason: 'Abusive messages', days: 91 })
      .expect(422);
    const suspended = (
      await asAdmin('post', `/${person.userId}/suspend`)
        .send({ reason: 'Abusive messages', days: 7 })
        .expect(200)
    ).body.data;
    expect(suspended).toMatchObject({ status: 'suspended' });
    expect(new Date(suspended.suspendedUntil).getTime()).toBe(h.clock.now().getTime() + 7 * DAY_MS);

    const refused = await login(person.email).expect(403);
    expect(refused.body).toMatchObject({
      code: 'account_suspended',
      detail: expect.stringContaining('until'),
    });

    // The sweep leaves it alone until the end date, then lifts it.
    await h.container.sweep();
    expect((await asAdmin('get', `/${person.userId}`).expect(200)).body.data.status).toBe('suspended');
    await h.container.db.prisma.user.update({
      where: { id: person.userId },
      data: { suspendedUntil: new Date(h.clock.now().getTime() - 1000) },
    });
    await h.container.sweep();
    const lifted = (await asAdmin('get', `/${person.userId}`).expect(200)).body.data;
    expect(lifted).toMatchObject({ status: 'active', suspendedUntil: null });
    await login(person.email).expect(200);
  });

  it('keeps encrypted admin notes and shows the account activity', async () => {
    await asAdmin('post', `/${person.userId}/notes`)
      .send({ body: 'Called about a refund on 2 Jan.' })
      .expect(201);
    await asAdmin('post', `/${person.userId}/notes`).send({ body: 'Promised a callback.' }).expect(201);
    const notes = (await asAdmin('get', `/${person.userId}/notes`).expect(200)).body.data;
    expect(notes.map((note: { body: string }) => note.body)).toEqual([
      'Promised a callback.',
      'Called about a refund on 2 Jan.',
    ]);
    expect(notes[0]).toMatchObject({ authorId: admin.userId, authorName: expect.any(String) });
    const [row] = await h.container.db.prisma.adminNote.findMany({ take: 1 });
    expect(Buffer.from(row!.bodyCipher).toString('utf8')).not.toContain('callback');
    await h.http
      .get(`/api/v1/admin/users/${person.userId}/notes`)
      .set(bearer(person.accessToken))
      .expect(403);

    await asAdmin('post', `/${person.userId}/restrict`).send({ reason: 'Checking a report.' }).expect(200);
    const activity = (await asAdmin('get', `/${person.userId}/activity`).expect(200)).body.data as {
      kind: string;
      at: string;
    }[];
    expect(activity).toContainEqual(
      expect.objectContaining({ kind: 'admin_action', action: 'users.restricted', by: expect.any(String) }),
    );
    expect(activity).toContainEqual(expect.objectContaining({ kind: 'signed_in', ip: expect.any(String) }));
    const times = activity.map((item) => new Date(item.at).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("changes another admin's name, and only an admin's", async () => {
    expect((await asAdmin('patch', `/${person.userId}`).send({ fullName: 'Tunde B.' })).body.code).toBe(
      'not_admin',
    );
    await asAdmin('post', `/${person.userId}/admin`).expect(404);
    await h.http
      .put(`/api/v1/admin/users/${person.userId}/admin`)
      .set(bearer(admin.accessToken))
      .send({ roles: ['operations'] })
      .expect(200);
    const renamed = await asAdmin('patch', `/${person.userId}`)
      .send({ fullName: 'Tunde Bello-Ade' })
      .expect(200);
    expect(renamed.body.data.fullName).toBe('Tunde Bello-Ade');
    await asAdmin('patch', `/${admin.userId}`).send({ fullName: 'Me Myself' }).expect(403);
  });

  it('pages through accounts with a cursor', async () => {
    for (const name of ['Ada One', 'Bola Two', 'Chidi Three']) await signUpVerified(h, { fullName: name });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = (await asAdmin('get', '/list')
        .query({ role: 'customer', limit: 2, ...(cursor ? { cursor } : {}) })
        .expect(200)) as { body: { data: { id: string }[]; nextCursor: string | null } };
      seen.push(...page.body.data.map((row) => row.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    const all = (await asAdmin('get', '/list').query({ role: 'customer' }).expect(200)).body.data as {
      id: string;
    }[];
    expect(all.length).toBeGreaterThanOrEqual(4);
    expect(seen).toEqual(all.map((row) => row.id));
    await asAdmin('get', '/list?cursor=not-a-cursor').expect(422);
  });
});
