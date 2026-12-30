import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifiedArtisan } from '../../helpers/artisans.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, PASSWORD, signInAdmin, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

describe('admin users', () => {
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

  const asAdmin = (method: 'get' | 'put' | 'post' | 'delete', path: string) =>
    h.http[method](`/api/v1/admin/users${path}`).set(bearer(admin.accessToken));
  const login = (email: string) =>
    h.http
      .post('/api/v1/auth/login')
      .set('X-Device-Id', 'device-aaaaaaaaaaaaaaaa')
      .send({ email, password: PASSWORD });
  const decisions = async (userId: string) =>
    (
      (await h.http
        .get(`/api/v1/admin/decisions?subjectId=${userId}`)
        .set(bearer(admin.accessToken))
        .expect(200)) as { body: { data: { action: string; adminId: string; details: unknown }[] } }
    ).body.data;

  it('finds an account by email, for admins only', async () => {
    await h.http
      .get('/api/v1/admin/users')
      .query({ email: person.email })
      .set(bearer(person.accessToken))
      .expect(403);

    const res = await asAdmin('get', '').query({ email: person.email.toUpperCase() }).expect(200);
    expect(res.body.data).toMatchObject({
      id: person.userId,
      fullName: 'Tunde Bello',
      email: person.email,
      emailVerified: true,
      status: 'active',
      roles: ['customer'],
      profiles: { customer: false, artisan: false },
      canDelete: true,
    });
    await asAdmin('get', `/${person.userId}`).expect(200);
    await asAdmin('get', '').query({ email: 'nobody@askmico.com' }).expect(404);
  });

  it('makes admins with roles, changes their roles, and removing signs them out', async () => {
    await asAdmin('put', `/${person.userId}/admin`).send({}).expect(422);
    const granted = await asAdmin('put', `/${person.userId}/admin`)
      .send({ roles: ['support'] })
      .expect(200);
    expect(granted.body.data).toMatchObject({ roles: ['customer', 'admin'], adminRoles: ['support'] });
    // The same roles again change nothing.
    await asAdmin('put', `/${person.userId}/admin`)
      .send({ roles: ['support'] })
      .expect(200);
    const changed = await asAdmin('put', `/${person.userId}/admin`)
      .send({ roles: ['support', 'finance', 'finance'] })
      .expect(200);
    expect(changed.body.data.adminRoles).toEqual(['support', 'finance']);

    const auth = bearer(person.accessToken);
    await h.http.put('/api/v1/auth/session/role').set(auth).send({ role: 'admin' }).expect(200);
    await h.http.get('/api/v1/admin/users').query({ email: admin.email }).set(auth).expect(200);

    const removed = await asAdmin('delete', `/${person.userId}/admin`).expect(200);
    expect(removed.body.data).toMatchObject({ roles: ['customer'], adminRoles: [] });
    await h.http.get('/api/v1/admin/users').query({ email: admin.email }).set(auth).expect(401);
    expect((await asAdmin('delete', `/${person.userId}/admin`).expect(409)).body.code).toBe('not_admin');

    expect(await decisions(person.userId)).toEqual([
      expect.objectContaining({ action: 'users.admin_removed', adminId: admin.userId }),
      expect.objectContaining({
        action: 'users.admin_roles_changed',
        details: { from: ['support'], to: ['support', 'finance'] },
      }),
      expect.objectContaining({
        action: 'users.admin_granted',
        adminId: admin.userId,
        details: { roles: ['support'] },
      }),
    ]);
  });

  it('never lets an admin change their own account', async () => {
    for (const [method, path] of [
      ['delete', '/admin'],
      ['put', '/admin'],
      ['post', '/suspend'],
      ['delete', ''],
    ] as const) {
      const res = await asAdmin(method, `/${admin.userId}${path}`)
        .send({ reason: 'Testing', roles: ['support'] })
        .expect(403);
      expect(res.body.code).toBe('not_on_yourself');
    }
  });

  it('suspends an account, signing it out, and lets it back in when reactivated', async () => {
    await asAdmin('post', `/${person.userId}/suspend`).send({}).expect(422);
    const suspended = await asAdmin('post', `/${person.userId}/suspend`)
      .send({ reason: 'Reported for fraud' })
      .expect(200);
    expect(suspended.body.data.status).toBe('suspended');
    await h.http.get('/api/v1/notifications').set(bearer(person.accessToken)).expect(401);
    expect((await login(person.email).expect(403)).body.code).toBe('account_suspended');

    const back = await asAdmin('post', `/${person.userId}/reactivate`).expect(200);
    expect(back.body.data.status).toBe('active');
    await login(person.email).expect(200);
    expect((await asAdmin('post', `/${person.userId}/reactivate`).expect(409)).body.code).toBe(
      'not_suspended',
    );

    expect(await decisions(person.userId)).toEqual([
      expect.objectContaining({ action: 'users.reactivated' }),
      expect.objectContaining({
        action: 'users.suspended',
        details: { reason: 'Reported for fraud', until: null },
      }),
    ]);
  });

  it('takes a suspended artisan out of search until they are reactivated', async () => {
    const { artisan } = await verifiedArtisan(h, {}, admin);
    const listed = () =>
      h.container.db.prisma.providerListing.count({ where: { providerId: artisan.userId } });
    expect(await listed()).toBe(1);

    await asAdmin('post', `/${artisan.userId}/suspend`).send({ reason: 'Reported for fraud' }).expect(200);
    expect(await listed()).toBe(0);
    await asAdmin('post', `/${artisan.userId}/reactivate`).expect(200);
    expect(await listed()).toBe(1);
  });

  it('deletes only accounts that never did anything', async () => {
    await h.http.get('/api/v1/customers/me/profile').set(bearer(person.accessToken)).expect(200);
    const inUse = await asAdmin('delete', `/${person.userId}`).expect(409);
    expect(inUse.body.code).toBe('account_in_use');

    const unused = await signUpVerified(h);
    await asAdmin('delete', `/${unused.userId}`).expect(204);
    await asAdmin('get', `/${unused.userId}`).expect(404);
    await login(unused.email).expect(401);
    expect(await h.container.db.prisma.notification.count({ where: { userId: unused.userId } })).toBe(0);
    expect(await decisions(unused.userId)).toEqual([expect.objectContaining({ action: 'users.deleted' })]);
  });
});
