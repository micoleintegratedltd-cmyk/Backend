import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN_AREAS } from '../../../src/shared/kernel/index.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import {
  bearer,
  signInAdmin,
  signInAdminWith,
  signUpVerified,
  type SignedInUser,
} from '../../helpers/identity.js';

describe('admin roles', () => {
  let h: Harness;
  let boss: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    boss = await signInAdmin(h);
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser, method: 'get' | 'put' | 'post' | 'delete', path: string) =>
    h.http[method](`/api/v1${path}`).set(bearer(user.accessToken));

  it('makes the first admin a super admin and tells each admin which parts they can open', async () => {
    expect((await as(boss, 'get', '/auth/me').expect(200)).body.data).toMatchObject({
      adminRoles: ['super_admin'],
      adminAreas: Object.keys(ADMIN_AREAS),
    });
    const finance = await signInAdminWith(h, ['finance']);
    expect((await as(finance, 'get', '/auth/me').expect(200)).body.data).toMatchObject({
      adminRoles: ['finance'],
      adminAreas: ['accounts', 'bookings', 'payments'],
    });
    const customer = await signUpVerified(h);
    expect((await as(customer, 'get', '/auth/me').expect(200)).body.data).toMatchObject({
      adminRoles: [],
      adminAreas: [],
    });
  });

  it('lists the fixed roles and what each one can use, for any admin', async () => {
    const support = await signInAdminWith(h, ['support']);
    const roles = (await as(support, 'get', '/admin/roles').expect(200)).body.data as {
      role: string;
      areas: string[];
    }[];
    expect(roles.map((item) => item.role)).toEqual([
      'super_admin',
      'operations',
      'disputes',
      'finance',
      'support',
    ]);
    expect(roles.find((item) => item.role === 'support')?.areas).toEqual(['accounts', 'bookings', 'support']);
    expect(roles.find((item) => item.role === 'super_admin')?.areas).toEqual(Object.keys(ADMIN_AREAS));
    await as(await signUpVerified(h), 'get', '/admin/roles').expect(403);
  });

  it("opens only the parts of the admin side an admin's roles cover", async () => {
    const finance = await signInAdminWith(h, ['finance']);
    const someone = await signUpVerified(h);
    for (const path of [
      '/admin/payments/transactions',
      '/admin/subscriptions/plans',
      '/admin/jobs',
      '/admin/users/list',
      `/admin/users/${someone.userId}/notes`,
    ]) {
      const res = await as(finance, 'get', path);
      expect(res.status, path).toBe(200);
    }
    for (const [method, path] of [
      ['get', '/admin/disputes'],
      ['get', '/admin/decisions'],
      ['get', '/admin/catalog/categories'],
      ['get', '/admin/artisans'],
      ['get', '/admin/verification/cases'],
      ['get', '/admin/support/conversations'],
      ['get', '/admin/products'],
      ['get', '/admin/orders/issues'],
      ['post', `/admin/users/${someone.userId}/suspend`],
      ['put', `/admin/users/${someone.userId}/admin`],
      ['post', `/admin/jobs/${randomUUID()}/cancel`],
    ] as const) {
      const res = await as(finance, method, path).send({ reason: 'Checking access', roles: ['support'] });
      expect([res.status, res.body.code], path).toEqual([403, 'admin_role_required']);
    }
  });

  it('lets disputes admins act on a booking, while support can only escalate it', async () => {
    const disputes = await signInAdminWith(h, ['disputes']);
    const support = await signInAdminWith(h, ['support']);
    const jobId = randomUUID();
    const reason = { reason: 'Customer called about this booking.' };
    const refused = await as(support, 'post', `/admin/jobs/${jobId}/pause`).send(reason);
    expect([refused.status, refused.body.code]).toEqual([403, 'admin_role_required']);
    // Past the role check, the made-up booking is simply not found.
    await as(support, 'post', `/admin/jobs/${jobId}/escalate`).send(reason).expect(404);
    await as(disputes, 'post', `/admin/jobs/${jobId}/pause`).send(reason).expect(404);
  });

  it('lets only super admins give out roles, and new roles count straight away', async () => {
    const operations = await signInAdminWith(h, ['operations']);
    const finance = await signInAdminWith(h, ['finance']);
    const path = `/admin/users/${finance.userId}/admin`;
    const refused = await as(operations, 'put', path).send({ roles: ['super_admin'] });
    expect([refused.status, refused.body.code]).toEqual([403, 'admin_role_required']);
    await as(boss, 'put', path).send({ roles: [] }).expect(422);
    await as(boss, 'put', path)
      .send({ roles: ['boss'] })
      .expect(422);

    await as(finance, 'get', '/admin/disputes').expect(403);
    await as(boss, 'put', path)
      .send({ roles: ['disputes'] })
      .expect(200);
    await as(finance, 'get', '/admin/disputes').expect(200);
    await as(finance, 'get', '/admin/payments/transactions').expect(403);

    const list = (await as(boss, 'get', '/admin/users/list?adminRole=disputes').expect(200)).body.data as {
      id: string;
      adminRoles: string[];
    }[];
    expect(list).toEqual([expect.objectContaining({ id: finance.userId, adminRoles: ['disputes'] })]);
  });
});
