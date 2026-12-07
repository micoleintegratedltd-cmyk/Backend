import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { ArtisanServices } from '../application/services.js';
import { describePortfolio, describeProfile } from '../application/views.js';
import * as schema from './schemas.js';

/** /artisans/me: the signed-in artisan's public profile and portfolio. */
export function artisanProfileRoutes(services: ArtisanServices, guards: AuthGuards): Router {
  const router = Router();
  const { profiles } = services;
  router.use(guards.authenticate, guards.requireRole('artisan'));

  router.get('/progress', async (req, res) => {
    res.json({ data: await services.applications.progress(currentAuth(req).userId) });
  });

  router.get('/profile', async (req, res) => {
    res.json({ data: await describeProfile(services, await profiles.get(currentAuth(req).userId)) });
  });

  router.patch('/profile', async (req, res) => {
    const input = schema.profileSchema.parse(req.body);
    res.json({
      data: await describeProfile(services, await profiles.update(currentAuth(req).userId, input)),
    });
  });

  router.post('/profile/photo/upload', async (req, res) => {
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await profiles.beginPhotoUpload(currentAuth(req).userId, input) });
  });

  router.put('/profile/photo', async (req, res) => {
    const { key } = schema.attachSchema.parse(req.body);
    res.json({
      data: await describeProfile(services, await profiles.attachPhoto(currentAuth(req).userId, key)),
    });
  });

  router.delete('/profile/photo', async (req, res) => {
    await profiles.removePhoto(currentAuth(req).userId);
    res.status(204).end();
  });

  router.get('/portfolio', async (req, res) => {
    res.json({
      data: await describePortfolio(profiles, await profiles.listPortfolio(currentAuth(req).userId)),
    });
  });

  router.post('/portfolio/upload', async (req, res) => {
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await profiles.beginPortfolioUpload(currentAuth(req).userId, input) });
  });

  router.post('/portfolio', async (req, res) => {
    const { key, caption } = schema.portfolioSchema.parse(req.body);
    const photo = await profiles.addPortfolioPhoto(currentAuth(req).userId, key, caption);
    res.status(201).json({ data: (await describePortfolio(profiles, [photo]))[0] });
  });

  router.delete('/portfolio/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    await profiles.removePortfolioPhoto(currentAuth(req).userId, id);
    res.status(204).end();
  });

  return router;
}
