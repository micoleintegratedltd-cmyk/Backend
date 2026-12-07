import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import type { AuthGuards, IdentityApi } from '../../identity/index.js';
import type { CustomersServices } from '../application/services.js';
import { toAddressView, toNotificationView, toPreferencesView, toProfileView } from '../application/views.js';
import type { CustomerProfile } from '../domain/profile.js';
import * as schema from './schemas.js';

/** /customers/me: the signed-in customer's onboarding, profile, addresses, notifications and account. */
export function customerRoutes(
  services: CustomersServices,
  guards: AuthGuards,
  identity: IdentityApi,
): Router {
  const router = Router();
  const { profiles, addresses, notifications, account } = services;
  router.use(guards.authenticate, guards.requireRole('customer'));

  const profileView = async (userId: string, profile: CustomerProfile) => {
    const user = await identity.getUser(userId);
    if (!user) throw new NotFoundError('Account');
    return toProfileView(profile, user, await profiles.photoUrl(profile));
  };

  router.get('/setup', async (req, res) => {
    res.json({ data: await account.setup(currentAuth(req).userId) });
  });

  router.post('/onboarding/complete', async (req, res) => {
    res.json({ data: await account.completeOnboarding(currentAuth(req).userId) });
  });

  router.get('/account', async (req, res) => {
    res.json({ data: await account.summary(currentAuth(req).userId) });
  });

  router.get('/profile', async (req, res) => {
    const { userId } = currentAuth(req);
    res.json({ data: await profileView(userId, await profiles.get(userId)) });
  });

  router.patch('/profile', async (req, res) => {
    const { userId } = currentAuth(req);
    const input = schema.profileSchema.parse(req.body);
    res.json({ data: await profileView(userId, await profiles.update(userId, input)) });
  });

  router.post('/profile/photo/upload', async (req, res) => {
    const input = schema.photoUploadSchema.parse(req.body);
    res.status(201).json({ data: await profiles.beginPhotoUpload(currentAuth(req).userId, input) });
  });

  router.put('/profile/photo', async (req, res) => {
    const { userId } = currentAuth(req);
    const { key } = schema.photoAttachSchema.parse(req.body);
    res.json({ data: await profileView(userId, await profiles.attachPhoto(userId, key)) });
  });

  router.delete('/profile/photo', async (req, res) => {
    await profiles.removePhoto(currentAuth(req).userId);
    res.status(204).end();
  });

  router.get('/preferences', async (req, res) => {
    const profile = await profiles.get(currentAuth(req).userId);
    res.json({ data: toPreferencesView(profile, await profiles.preferredCategories(profile)) });
  });

  router.put('/preferences', async (req, res) => {
    const input = schema.preferencesSchema.parse(req.body);
    const profile = await profiles.updatePreferences(currentAuth(req).userId, input);
    res.json({ data: toPreferencesView(profile, await profiles.preferredCategories(profile)) });
  });

  router.get('/addresses', async (req, res) => {
    res.json({ data: (await addresses.list(currentAuth(req).userId)).map(toAddressView) });
  });

  router.post('/addresses', async (req, res) => {
    const input = schema.addressSchema.parse(req.body);
    res.status(201).json({ data: toAddressView(await addresses.add(currentAuth(req).userId, input)) });
  });

  router.patch('/addresses/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const changes = schema.addressUpdateSchema.parse(req.body);
    res.json({ data: toAddressView(await addresses.update(currentAuth(req).userId, id, changes)) });
  });

  router.put('/addresses/:id/default', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: toAddressView(await addresses.setDefault(currentAuth(req).userId, id)) });
  });

  router.delete('/addresses/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    await addresses.remove(currentAuth(req).userId, id);
    res.status(204).end();
  });

  router.get('/notifications', async (req, res) => {
    res.json({ data: toNotificationView(await notifications.get(currentAuth(req).userId)) });
  });

  router.put('/notifications', async (req, res) => {
    const input = schema.notificationsSchema.parse(req.body);
    res.json({ data: toNotificationView(await notifications.update(currentAuth(req).userId, input)) });
  });

  return router;
}
