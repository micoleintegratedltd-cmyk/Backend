import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { AuthGuards } from '../../identity/index.js';
import type { AgenciesServices } from '../application/services.js';
import { toAccessView, toChangeView, toRequestView, toRoleView, toStaffView } from '../application/views.js';
import * as schema from './schemas.js';

// /agency: the owner's and staff's workspace. What each person can do comes from their role in the agency.
export function agencyRoutes(services: AgenciesServices, guards: AuthGuards): Router {
  const router = Router();
  const { access, roles, staff, joining, requests } = services;
  router.use(guards.authenticate, guards.requireRole('agency', 'agency_staff'));

  const staffView = async (agencyId: string, member: Parameters<typeof toStaffView>[0]) =>
    toStaffView(member, (await services.roleRepo.find(agencyId, member.roleId)) ?? undefined);

  router.get('/me', async (req, res) => {
    const me = await access.resolve(currentAuth(req).userId);
    const business = await services.businesses.planSubject(me.agencyId);
    res.json({ data: toAccessView(me, business?.name ?? null) });
  });

  // Roles and permissions
  router.get('/roles', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff', 'manage_roles');
    const list = await access.roles(me.agencyId);
    res.json({
      data: await Promise.all(
        list.map(async (role) => toRoleView(role, await services.staffRepo.countOnRole(role.id))),
      ),
    });
  });

  router.post('/roles', async (req, res) => {
    const owner = await access.owner(currentAuth(req).userId);
    const input = schema.roleSchema.parse(req.body);
    res.status(201).json({ data: toRoleView(await roles.create(owner, input), 0) });
  });

  router.patch('/roles/:id', async (req, res) => {
    const owner = await access.owner(currentAuth(req).userId);
    const { id } = schema.idParam.parse(req.params);
    const role = await roles.update(owner, id, schema.roleUpdateSchema.parse(req.body));
    res.json({ data: toRoleView(role, await services.staffRepo.countOnRole(role.id)) });
  });

  router.delete('/roles/:id', async (req, res) => {
    const owner = await access.owner(currentAuth(req).userId);
    const { id } = schema.idParam.parse(req.params);
    await roles.remove(owner, id);
    res.status(204).end();
  });

  // Every change to roles and staff, newest first.
  router.get('/changes', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff', 'manage_roles');
    const list = await services.changes.list(me.agencyId, { limit: 100 });
    res.json({ data: list.map(toChangeView) });
  });

  // Staff
  router.get('/staff', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff', 'assign_jobs');
    const list = await staff.list(me, schema.staffListQuery.parse(req.query));
    res.json({ data: await Promise.all(list.map((member) => staffView(me.agencyId, member))) });
  });

  router.post('/staff', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff');
    const member = await staff.invite(me, schema.inviteSchema.parse(req.body));
    res.status(201).json({ data: await staffView(me.agencyId, member) });
  });

  router.get('/staff/:id', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff', 'assign_jobs');
    const { id } = schema.idParam.parse(req.params);
    const member = await staff.get(me.agencyId, id);
    const [history, idDocumentUrl] = await Promise.all([
      staff.history(me.agencyId, id),
      me.permissions.has('manage_staff') ? joining.idDocumentUrl(member) : Promise.resolve(null),
    ]);
    res.json({
      data: { ...(await staffView(me.agencyId, member)), idDocumentUrl, history: history.map(toChangeView) },
    });
  });

  router.patch('/staff/:id', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff');
    const { id } = schema.idParam.parse(req.params);
    const member = await staff.update(me, id, schema.staffUpdateSchema.parse(req.body));
    res.json({ data: await staffView(me.agencyId, member) });
  });

  // The owner changes the role at once; others create a request the owner answers.
  router.post('/staff/:id/role', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff');
    const { id } = schema.idParam.parse(req.params);
    const { roleId, note } = schema.roleChangeSchema.parse(req.body);
    const result = await staff.changeRole(me, id, roleId, note ?? null);
    res.status(result.request ? 202 : 200).json({
      data: {
        staff: await staffView(me.agencyId, result.staff),
        request: result.request ? toRequestView(result.request) : null,
      },
    });
  });

  router.post('/staff/:id/activate', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff');
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await staffView(me.agencyId, await staff.activate(me, id)) });
  });

  router.post('/staff/:id/deactivate', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff');
    const { id } = schema.idParam.parse(req.params);
    const why = schema.staffExitSchema.parse(req.body ?? {});
    res.json({ data: await staffView(me.agencyId, await staff.deactivate(me, id, why)) });
  });

  router.post('/staff/:id/remove', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff');
    const { id } = schema.idParam.parse(req.params);
    const why = schema.staffExitSchema.parse(req.body ?? {});
    res.json({ data: await staffView(me.agencyId, await staff.remove(me, id, why)) });
  });

  router.post('/staff/:id/resend-invite', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff');
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await staffView(me.agencyId, await staff.resendInvite(me, id)) });
  });

  // Permission requests, answered by the owner.
  router.get('/permission-requests', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'manage_staff', 'manage_roles');
    const { status } = schema.requestListQuery.parse(req.query);
    res.json({ data: (await requests.list(me, status)).map(toRequestView) });
  });

  router.post('/permission-requests/:id/approve', async (req, res) => {
    const owner = await access.owner(currentAuth(req).userId);
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toRequestView(await requests.decide(owner, id, true)) });
  });

  router.post('/permission-requests/:id/reject', async (req, res) => {
    const owner = await access.owner(currentAuth(req).userId);
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toRequestView(await requests.decide(owner, id, false)) });
  });

  // The staff member's own name and working days.
  router.patch('/me/profile', guards.requireRole('agency_staff'), async (req, res) => {
    const input = schema.ownProfileSchema.parse(req.body);
    const member = await joining.updateOwnProfile(currentAuth(req).userId, input);
    res.json({ data: await staffView(member.agencyId, member) });
  });

  // The staff member's own ID document.
  router.post('/me/id/upload', guards.requireRole('agency_staff'), async (req, res) => {
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await joining.beginIdUpload(currentAuth(req).userId, file) });
  });

  router.post('/me/id', guards.requireRole('agency_staff'), async (req, res) => {
    const { key } = schema.keySchema.parse(req.body);
    const member = await joining.addIdDocument(currentAuth(req).userId, key);
    res.status(201).json({ data: await staffView(member.agencyId, member) });
  });

  return router;
}

// /agency-invites: the link in the invite email. Anyone with the link can see who it's from; joining needs
// the invited person's own account.
export function inviteRoutes(
  services: AgenciesServices,
  guards: AuthGuards,
  rateLimiter: RateLimiter,
): Router {
  const router = Router();
  const { joining } = services;
  // Invite links are long random tokens; this just stops anyone hammering them.
  router.use(rateLimiter.middleware('agency-invite-link', { points: 30, windowSeconds: 15 * 60 }));

  router.post('/preview', async (req, res) => {
    const { token } = schema.tokenSchema.parse(req.body);
    res.json({ data: await joining.preview(token) });
  });

  router.post('/decline', async (req, res) => {
    const { token, reason, note } = schema.declineInviteSchema.parse(req.body);
    await joining.decline(token, { reason, note });
    res.status(204).end();
  });

  router.post('/accept', guards.authenticate, async (req, res) => {
    const { token } = schema.tokenSchema.parse(req.body);
    const member = await joining.accept(currentAuth(req).userId, token);
    res.json({
      data: { staffId: member.id, agencyId: member.agencyId, status: member.status, role: 'agency_staff' },
    });
  });

  return router;
}
