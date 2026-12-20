import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { UserAdminService } from '../application/user-admin-service.js';
import { toAccountRow, toAccountView } from '../application/views.js';
import * as schema from './schemas.js';

// /admin/users: finding accounts, making and removing admins, suspending and deleting accounts.
export function adminUserRoutes(users: UserAdminService, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('admin'));

  router.get('/', async (req, res) => {
    const { email } = schema.findQuery.parse(req.query);
    res.json({ data: toAccountView(await users.findByEmail(email)) });
  });

  // Accounts by type, newest first. Emails are masked in the list; open one account to see it in full.
  router.get('/list', async (req, res) => {
    const filter = schema.listQuery.parse(req.query);
    res.json({ data: (await users.list(filter)).map(toAccountRow) });
  });

  // How many active accounts hold each role.
  router.get('/counts', async (_req, res) => {
    res.json({ data: Object.fromEntries(await users.countByRole()) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.get(id)) });
  });

  router.put('/:id/admin', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.grantAdmin(currentAuth(req).userId, id)) });
  });

  router.delete('/:id/admin', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.removeAdmin(currentAuth(req).userId, id)) });
  });

  router.post('/:id/suspend', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { reason } = schema.suspendSchema.parse(req.body);
    res.json({ data: toAccountView(await users.suspend(currentAuth(req).userId, id, reason)) });
  });

  router.post('/:id/reactivate', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAccountView(await users.reactivate(currentAuth(req).userId, id)) });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    await users.delete(currentAuth(req).userId, id);
    res.status(204).end();
  });

  return router;
}
