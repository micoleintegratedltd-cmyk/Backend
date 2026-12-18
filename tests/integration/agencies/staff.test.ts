import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { liveBusiness } from '../../helpers/businesses.js';
import { activeStaff, agencyRoles, invite, inviteToken, join, uploadId } from '../../helpers/agencies.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, refreshSession, signUpVerified, type SignedInUser } from '../../helpers/identity.js';

const DAY_SECONDS = 24 * 60 * 60;

describe('agency roles and staff', () => {
  let h: Harness;
  let owner: SignedInUser;

  beforeAll(() => {
    h = createHarness();
  });
  beforeEach(async () => {
    await h.reset();
    ({ owner } = await liveBusiness(h, { role: 'agency', name: 'PrimeCare Facility Agency' }));
  });
  afterAll(() => h.close());

  const as = (user: SignedInUser) => bearer(user.accessToken);
  const me = async (user: SignedInUser) =>
    (await h.http.get('/api/v1/agency/me').set(as(user)).expect(200)).body.data as {
      permissions: string[];
      staffStatus: string | null;
      isOwner: boolean;
    };

  it('starts with the five roles, lets only the owner change them, and keeps money for accountants', async () => {
    const roles = (await h.http.get('/api/v1/agency/roles').set(as(owner)).expect(200)).body.data;
    expect(roles.map((r: { kind: string }) => r.kind)).toEqual([
      'super_admin',
      'admin',
      'technician',
      'accountant',
      'worker',
    ]);
    expect(roles[0]).toMatchObject({ locked: true });
    expect(roles.find((r: { kind: string }) => r.kind === 'accountant').permissions).toContain(
      'view_finance',
    );
    expect((await me(owner)).isOwner).toBe(true);

    // Asking for money or role management on a custom role is quietly dropped.
    const custom = await h.http
      .post('/api/v1/agency/roles')
      .set(as(owner))
      .send({ name: 'Site inspector', permissions: ['view_assigned_jobs', 'view_finance', 'manage_roles'] })
      .expect(201);
    expect(custom.body.data.permissions).toEqual(['view_assigned_jobs']);

    const ids = await agencyRoles(h, owner);
    const tech = await h.http
      .patch(`/api/v1/agency/roles/${ids['technician']}`)
      .set(as(owner))
      .send({ permissions: ['view_assigned_jobs', 'update_jobs', 'view_finance'] })
      .expect(200);
    expect(tech.body.data.permissions).toEqual(['view_assigned_jobs', 'update_jobs']);
    const locked = await h.http
      .patch(`/api/v1/agency/roles/${ids['super_admin']}`)
      .set(as(owner))
      .send({ name: 'Boss' })
      .expect(409);
    expect(locked.body.code).toBe('role_locked');
    await h.http.delete(`/api/v1/agency/roles/${ids['worker']}`).set(as(owner)).expect(409);
    await h.http.delete(`/api/v1/agency/roles/${ids['Site inspector']}`).set(as(owner)).expect(204);

    const log = (await h.http.get('/api/v1/agency/changes').set(as(owner)).expect(200)).body.data;
    expect(log.map((c: { kind: string }) => c.kind)).toEqual([
      'role_deleted',
      'role_updated',
      'role_created',
    ]);

    // Only agencies and their staff get in.
    const customer = await signUpVerified(h);
    await h.http.get('/api/v1/agency/roles').set(as(customer)).expect(403);
    const sole = await liveBusiness(h, { fullName: 'Kemi Bello', name: 'Kemi Cleaners' });
    await h.http.get('/api/v1/agency/me').set(as(sole.owner)).expect(403);
  });

  it('invites someone who joins, uploads an ID and is activated', async () => {
    const roles = await agencyRoles(h, owner);
    const { staffId, email } = await invite(h, owner, roles['worker']!);
    const listed = (await h.http.get('/api/v1/agency/staff').set(as(owner)).expect(200)).body.data;
    expect(listed).toEqual([
      expect.objectContaining({
        id: staffId,
        status: 'invited',
        role: expect.objectContaining({ kind: 'worker' }),
      }),
    ]);

    const token = inviteToken(h, email);
    const preview = await h.http.post('/api/v1/agency-invites/preview').send({ token }).expect(200);
    expect(preview.body.data).toMatchObject({ agencyName: 'PrimeCare Facility Agency', role: 'Worker' });

    // Someone else's account can't use the link.
    const stranger = await signUpVerified(h);
    const wrong = await h.http
      .post('/api/v1/agency-invites/accept')
      .set(as(stranger))
      .send({ token })
      .expect(404);
    expect(wrong.body.code).toBe('invite_invalid');

    const member = await join(h, email);
    const pending = await me(member);
    expect(pending).toMatchObject({ isOwner: false, staffStatus: 'pending', permissions: [] });
    // The link only works once.
    await h.http.post('/api/v1/agency-invites/accept').set(as(member)).send({ token }).expect(404);

    const early = await h.http.post(`/api/v1/agency/staff/${staffId}/activate`).set(as(owner)).expect(422);
    expect(early.body.code).toBe('id_missing');
    await uploadId(h, member);
    const detail = (await h.http.get(`/api/v1/agency/staff/${staffId}`).set(as(owner)).expect(200)).body.data;
    expect(detail.idDocumentUrl).toBeTruthy();
    await h.http.post(`/api/v1/agency/staff/${staffId}/activate`).set(as(owner)).expect(200);

    expect((await me(member)).permissions.sort()).toEqual(['update_jobs', 'view_assigned_jobs']);
    // A worker can't see the staff list or the change log.
    expect((await h.http.get('/api/v1/agency/staff').set(as(member)).expect(403)).body.code).toBe(
      'permission_required',
    );
    await h.http.get('/api/v1/agency/changes').set(as(member)).expect(403);

    const history = (await h.http.get(`/api/v1/agency/staff/${staffId}`).set(as(owner)).expect(200)).body.data
      .history;
    expect(history.map((c: { kind: string }) => c.kind)).toEqual([
      'staff_activated',
      'id_uploaded',
      'invite_accepted',
      'staff_invited',
    ]);
  });

  it('refuses expired invites and accounts that already work as providers', async () => {
    const roles = await agencyRoles(h, owner);
    const late = await invite(h, owner, roles['worker']!);
    h.clock.advance(8 * DAY_SECONDS);
    await refreshSession(h, owner);
    await h.http
      .post('/api/v1/agency-invites/preview')
      .send({ token: inviteToken(h, late.email) })
      .expect(404);
    await h.http.post(`/api/v1/agency/staff/${late.staffId}/resend-invite`).set(as(owner)).expect(200);
    await h.http
      .post('/api/v1/agency-invites/preview')
      .send({ token: inviteToken(h, late.email) })
      .expect(200);

    const artisanInvite = await invite(h, owner, roles['worker']!);
    const artisan = await signUpVerified(h, { email: artisanInvite.email, role: 'artisan' });
    const clash = await h.http
      .post('/api/v1/agency-invites/accept')
      .set(as(artisan))
      .send({ token: inviteToken(h, artisanInvite.email) })
      .expect(422);
    expect(clash.body.code).toBe('role_clash');
  });

  it('lets an admin manage workers without handing out more than they have, and sends role changes to the owner', async () => {
    const { member: admin } = await activeStaff(h, owner, 'admin', 'Kunle Ajayi');
    const roles = await agencyRoles(h, admin);
    const worker = await invite(h, admin, roles['worker']!, 'Emeka Nwosu');

    // Admins can't create accountants, change roles directly or edit roles.
    const tooMuch = await h.http
      .post('/api/v1/agency/staff')
      .set(as(admin))
      .send({
        fullName: 'Ada Obi',
        email: 'ada.obi@gmail.com',
        roleId: roles['accountant'],
        skills: [],
        workingDays: [],
      })
      .expect(403);
    expect(tooMuch.body.code).toBe('permission_required');
    await h.http
      .post('/api/v1/agency/roles')
      .set(as(admin))
      .send({ name: 'Helper', permissions: [] })
      .expect(403);

    const asked = await h.http
      .post(`/api/v1/agency/staff/${worker.staffId}/role`)
      .set(as(admin))
      .send({ roleId: roles['technician'], note: 'He has passed his AC course.' })
      .expect(202);
    expect(asked.body.data.request).toMatchObject({ status: 'pending' });
    expect(asked.body.data.staff.role.kind).toBe('worker');
    await h.http
      .post(`/api/v1/agency/permission-requests/${asked.body.data.request.id}/approve`)
      .set(as(admin))
      .expect(403);

    const pending = (
      await h.http.get('/api/v1/agency/permission-requests?status=pending').set(as(owner)).expect(200)
    ).body.data;
    expect(pending).toHaveLength(1);
    await h.http
      .post(`/api/v1/agency/permission-requests/${pending[0].id}/approve`)
      .set(as(owner))
      .expect(200);
    const after = (await h.http.get(`/api/v1/agency/staff/${worker.staffId}`).set(as(owner)).expect(200)).body
      .data;
    expect(after.role.kind).toBe('technician');
    expect(after.history.map((c: { kind: string }) => c.kind)).toContain('role_change_approved');

    // The owner changes roles straight away.
    const direct = await h.http
      .post(`/api/v1/agency/staff/${worker.staffId}/role`)
      .set(as(owner))
      .send({ roleId: roles['worker'] })
      .expect(200);
    expect(direct.body.data).toMatchObject({ request: null, staff: { role: { kind: 'worker' } } });
  });

  it('keeps to the plan staff limit', async () => {
    const roles = await agencyRoles(h, owner);
    const invited = [];
    for (let i = 0; i < 5; i += 1) invited.push(await invite(h, owner, roles['worker']!, `Worker ${i}`));
    const full = await h.http
      .post('/api/v1/agency/staff')
      .set(as(owner))
      .send({
        fullName: 'One More',
        email: 'one.more@gmail.com',
        roleId: roles['worker'],
        skills: [],
        workingDays: [],
      })
      .expect(422);
    expect(full.body.code).toBe('staff_limit');

    await h.http.post(`/api/v1/agency/staff/${invited[0]!.staffId}/remove`).set(as(owner)).expect(200);
    await invite(h, owner, roles['worker']!, 'One More');
  });

  it('takes the staff role away and signs the person out when they are removed', async () => {
    const { member, staffId } = await activeStaff(h, owner, 'worker');
    await h.http.post(`/api/v1/agency/staff/${staffId}/deactivate`).set(as(owner)).expect(200);
    expect((await me(member)).permissions).toEqual([]);

    await h.http.post(`/api/v1/agency/staff/${staffId}/remove`).set(as(owner)).expect(200);
    await h.http.get('/api/v1/agency/me').set(as(member)).expect(401);
    const removed = (await h.http.get('/api/v1/agency/staff?status=removed').set(as(owner)).expect(200)).body
      .data;
    expect(removed.map((s: { id: string }) => s.id)).toEqual([staffId]);
  });
});
