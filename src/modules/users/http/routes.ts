import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { ADMIN_ROLES, areasFor, nextCursor } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { UserAdminService } from '../application/user-admin-service.js';
import { toAccountRow, toAccountView } from '../application/views.js';
import * as schema from './schemas.js';

// /admin/users: finding accounts, making and removing admins, suspending, restricting and deleting accounts,
// and admin notes.
export function adminUserRoutes(users: UserAdminService, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('accounts'));
  const admins = guards.requireAdmin('admins');
  const status = guards.requireAdmin('account_status');

  router.get('/', async (req, res) => {
    const { email } = schema.findQuery.parse(req.query);
    res.json({ data: toAccountView(await users.findByEmail(email)) });
  });

  // Accounts by type, newest first, a page at a time. Emails are masked in the list; open one account to see
  // it in full.
  router.get('/list', async (req, res) => {
    const { cursor, ...filter } = schema.listQuery.parse(req.query);
    const list = await users.list({ ...filter, before: cursor });
    res.json({ data: list.map(toAccountRow), nextCursor: nextCursor(list, filter.limit) });
  });

  // How many active accounts hold each role.
  router.get('/counts', async (_req, res) => {
    res.json({ data: Object.fromEntries(await users.countByRole()) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.get(id)) });
  });

  // Makes the account an admin with these roles, or changes the roles of one who already is.
  router.put('/:id/admin', admins, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { roles } = schema.adminRolesSchema.parse(req.body);
    res.json({ data: toAccountView(await users.setAdminRoles(currentAuth(req).userId, id, roles)) });
  });

  router.delete('/:id/admin', admins, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.removeAdmin(currentAuth(req).userId, id)) });
  });

  router.post('/:id/suspend', status, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason, days } = schema.suspendSchema.parse(req.body);
    res.json({ data: toAccountView(await users.suspend(currentAuth(req).userId, id, reason, days)) });
  });

  router.post('/:id/restrict', status, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.restrictSchema.parse(req.body);
    res.json({ data: toAccountView(await users.restrict(currentAuth(req).userId, id, reason)) });
  });

  router.delete('/:id/restrict', status, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.unrestrict(currentAuth(req).userId, id)) });
  });

  router.patch('/:id', admins, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { fullName } = schema.renameSchema.parse(req.body);
    res.json({ data: toAccountView(await users.renameAdmin(currentAuth(req).userId, id, fullName)) });
  });

  router.get('/:id/notes', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await users.notes(id) });
  });

  router.post('/:id/notes', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { body } = schema.noteSchema.parse(req.body);
    res.status(201).json({ data: await users.addNote(currentAuth(req).userId, id, body) });
  });

  router.get('/:id/activity', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await users.activity(id) });
  });

  router.post('/:id/reactivate', status, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.reactivate(currentAuth(req).userId, id)) });
  });

  router.delete('/:id', status, async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    await users.delete(currentAuth(req).userId, id);
    res.status(204).end();
  });

  return router;
}

// /admin/roles: the fixed admin roles and the parts of the admin side each one can use, for every admin to see.
export function adminRoleRoutes(guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin());

  router.get('/', (_req, res) => {
    res.json({ data: ADMIN_ROLES.map((role) => ({ role, areas: areasFor([role]) })) });
  });

  return router;
}
