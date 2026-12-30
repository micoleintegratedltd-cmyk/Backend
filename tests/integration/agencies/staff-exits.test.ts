import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activeStaff, agencyRoles, invite, inviteToken } from '../../helpers/agencies.js';
import { liveBusiness } from '../../helpers/businesses.js';
import { createHarness, type Harness } from '../../helpers/harness.js';
import { bearer, type SignedInUser } from '../../helpers/identity.js';

describe('agency staff coming and going', () => {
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

  it('lets an invited person decline with a reason and tells the owner', async () => {
    const roles = await agencyRoles(h, owner);
    const { staffId, email } = await invite(h, owner, roles.worker!, 'Musa Danjuma');
    const token = inviteToken(h, email);

    await h.http.post('/api/v1/agency-invites/decline').send({ token, reason: 'other' }).expect(422);
    await h.http
      .post('/api/v1/agency-invites/decline')
      .send({ token, reason: 'joined_another_agency' })
      .expect(204);

    const declined = (await h.http.get('/api/v1/agency/staff?status=declined').set(as(owner)).expect(200))
      .body.data;
    expect(declined).toEqual([
      expect.objectContaining({ id: staffId, status: 'declined', statusReason: 'joined_another_agency' }),
    ]);
    const notices = (await h.http.get('/api/v1/notifications').set(as(owner)).expect(200)).body.data;
    expect(notices[0]).toMatchObject({ type: 'invite_declined', title: 'Musa Danjuma declined your invite' });

    // The link can't be used again, to decline or to join.
    await h.http.post('/api/v1/agency-invites/decline').send({ token, reason: 'not_interested' }).expect(404);
  });

  it('keeps the reason a member was deactivated or removed, and clears it when they come back', async () => {
    const { staffId } = await activeStaff(h, owner, 'worker', 'Emeka Nwosu');

    await h.http
      .post(`/api/v1/agency/staff/${staffId}/deactivate`)
      .set(as(owner))
      .send({ reason: 'other' })
      .expect(422);
    const off = await h.http
      .post(`/api/v1/agency/staff/${staffId}/deactivate`)
      .set(as(owner))
      .send({ reason: 'on_leave', note: 'Back after the Sallah break.' })
      .expect(200);
    expect(off.body.data).toMatchObject({
      status: 'inactive',
      statusReason: 'on_leave',
      statusNote: 'Back after the Sallah break.',
    });

    const on = await h.http.post(`/api/v1/agency/staff/${staffId}/activate`).set(as(owner)).expect(200);
    expect(on.body.data).toMatchObject({ status: 'active', statusReason: null, statusNote: null });

    const gone = await h.http
      .post(`/api/v1/agency/staff/${staffId}/remove`)
      .set(as(owner))
      .send({ reason: 'left_the_agency' })
      .expect(200);
    expect(gone.body.data).toMatchObject({
      status: 'removed',
      statusReason: 'left_the_agency',
      statusNote: null,
    });
  });

  it('still deactivates without a reason, for older apps', async () => {
    const { staffId } = await activeStaff(h, owner, 'worker', 'Emeka Nwosu');
    const off = await h.http.post(`/api/v1/agency/staff/${staffId}/deactivate`).set(as(owner)).expect(200);
    expect(off.body.data).toMatchObject({ status: 'inactive', statusReason: null });
  });

  it('lets a member fix their own name and working days, but not their role', async () => {
    const { member, staffId } = await activeStaff(h, owner, 'worker', 'Emeka Nwosu');

    await h.http.patch('/api/v1/agency/me/profile').set(as(member)).send({}).expect(422);
    const updated = await h.http
      .patch('/api/v1/agency/me/profile')
      .set(as(member))
      .send({ fullName: 'Emeka Chukwuemeka Nwosu', workingDays: ['mon', 'wed', 'fri'], roleId: 'ignored' })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      id: staffId,
      fullName: 'Emeka Chukwuemeka Nwosu',
      workingDays: ['mon', 'wed', 'fri'],
    });

    await h.http
      .patch('/api/v1/agency/me/profile')
      .set(as(owner))
      .send({ fullName: 'Someone Else' })
      .expect(403);
  });
});
