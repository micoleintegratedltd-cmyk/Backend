import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { PushDeviceRepository } from '../domain/repositories.js';
import * as schema from './schemas.js';

// A person keeps push notifications on this many devices; older ones drop off.
const DEVICES_PER_USER = 10;

// /notifications/devices: the phones and browsers that get push notifications. The app registers its
// Firebase token after login and whenever it changes, and removes it before logging out.
export function deviceRoutes(devices: PushDeviceRepository, guards: AuthGuards, clock: Clock): Router {
  const router = Router();
  router.use(guards.authenticate);

  router.put('/', async (req, res) => {
    const { token, platform } = schema.deviceSchema.parse(req.body);
    const userId = currentAuth(req).userId;
    await devices.register(userId, token, platform, clock.now());
    await devices.keepNewest(userId, DEVICES_PER_USER);
    res.status(204).end();
  });

  router.delete('/', async (req, res) => {
    const { token } = schema.deviceTokenSchema.parse(req.body);
    await devices.remove(currentAuth(req).userId, token);
    res.status(204).end();
  });

  return router;
}
