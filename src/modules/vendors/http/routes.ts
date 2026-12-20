import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { VendorsServices } from '../application/services.js';
import { toStoreView } from '../application/views.js';
import * as schema from './schemas.js';

// /vendors/me: the vendor's own store.
export function storeRoutes(services: VendorsServices, guards: AuthGuards): Router {
  const router = Router();
  const { store } = services;
  router.use(guards.authenticate, guards.requireRole('vendor'));

  router.get('/', async (req, res) => {
    res.json({ data: await toStoreView(store, await store.get(currentAuth(req).userId)) });
  });

  router.patch('/', async (req, res) => {
    const input = schema.storeSchema.parse(req.body);
    res.json({ data: await toStoreView(store, await store.update(currentAuth(req).userId, input)) });
  });

  router.post('/publish', async (req, res) => {
    res.json({ data: await toStoreView(store, await store.publish(currentAuth(req).userId)) });
  });

  router.post('/images/upload', async (req, res) => {
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await store.beginImageUpload(currentAuth(req).userId, file) });
  });

  router.put('/logo', async (req, res) => {
    const { key } = schema.imageSchema.parse(req.body);
    res.json({ data: await toStoreView(store, await store.setImage(currentAuth(req).userId, 'logo', key)) });
  });

  router.put('/cover', async (req, res) => {
    const { key } = schema.imageSchema.parse(req.body);
    res.json({ data: await toStoreView(store, await store.setImage(currentAuth(req).userId, 'cover', key)) });
  });

  return router;
}
