import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import { nextCursor } from '../../../shared/kernel/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { BusinessServices } from '../application/services.js';
import {
  describeBusiness,
  describeOffering,
  describePortfolio,
  describePreview,
} from '../application/views.js';
import * as schema from './schemas.js';

// /businesses/me: the signed-in owner's business page, its services and its portfolio.
export function businessRoutes(services: BusinessServices, guards: AuthGuards): Router {
  const router = Router();
  const { profiles, offerings } = services;
  router.use(guards.authenticate, guards.requireRole('sme', 'agency'));

  router.get('/', async (req, res) => {
    res.json({ data: await describeBusiness(services, await profiles.get(currentAuth(req).userId)) });
  });

  router.patch('/', async (req, res) => {
    const input = schema.businessSchema.parse(req.body);
    const business = await profiles.update(currentAuth(req).userId, input);
    res.json({ data: await describeBusiness(services, business) });
  });

  router.get('/preview', async (req, res) => {
    res.json({ data: await describePreview(services, await profiles.get(currentAuth(req).userId)) });
  });

  router.post('/publish', async (req, res) => {
    const business = await profiles.publish(currentAuth(req).userId);
    res.json({ data: await describeBusiness(services, business) });
  });

  router.post('/logo/upload', async (req, res) => {
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await profiles.beginLogoUpload(currentAuth(req).userId, input) });
  });

  router.put('/logo', async (req, res) => {
    const { key } = schema.attachSchema.parse(req.body);
    const business = await profiles.attachLogo(currentAuth(req).userId, key);
    res.json({ data: await describeBusiness(services, business) });
  });

  router.delete('/logo', async (req, res) => {
    await profiles.removeLogo(currentAuth(req).userId);
    res.status(204).end();
  });

  router.get('/portfolio', async (req, res) => {
    const photos = await profiles.listPortfolio(currentAuth(req).userId);
    res.json({ data: await describePortfolio(profiles, photos) });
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

  router.get('/services', async (req, res) => {
    const list = await offerings.list(currentAuth(req).userId);
    res.json({ data: await Promise.all(list.map((offering) => describeOffering(services, offering))) });
  });

  router.post('/services', guards.unrestricted, async (req, res) => {
    const input = schema.newOfferingSchema.parse(req.body);
    const offering = await offerings.create(currentAuth(req).userId, input);
    res.status(201).json({ data: await describeOffering(services, offering) });
  });

  router.get('/services/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    res.json({ data: await describeOffering(services, await offerings.get(currentAuth(req).userId, id)) });
  });

  router.patch('/services/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.offeringSchema.parse(req.body);
    const offering = await offerings.update(currentAuth(req).userId, id, input);
    res.json({ data: await describeOffering(services, offering) });
  });

  router.delete('/services/:id', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    await offerings.remove(currentAuth(req).userId, id);
    res.status(204).end();
  });

  router.post('/services/:id/publish', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const offering = await offerings.publish(currentAuth(req).userId, id);
    res.json({ data: await describeOffering(services, offering) });
  });

  router.post('/services/:id/unpublish', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const offering = await offerings.unpublish(currentAuth(req).userId, id);
    res.json({ data: await describeOffering(services, offering) });
  });

  router.post('/services/:id/photos/upload', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const input = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await offerings.beginPhotoUpload(currentAuth(req).userId, id, input) });
  });

  router.post('/services/:id/photos', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { key } = schema.offeringPhotoSchema.parse(req.body);
    const photo = await offerings.addPhoto(currentAuth(req).userId, id, key);
    res.status(201).json({ data: { id: photo.id, url: await offerings.fileUrl(photo.key) } });
  });

  router.delete('/services/:id/photos/:photoId', async (req, res) => {
    const { id, photoId } = schema.photoParams.parse(req.params);
    await offerings.removePhoto(currentAuth(req).userId, id, photoId);
    res.status(204).end();
  });

  return router;
}

// /admin/businesses: checking services after they go live.
export function adminBusinessRoutes(services: BusinessServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireAdmin('listings'));

  router.get('/services', async (req, res) => {
    const { status, cursor, limit } = schema.adminQueueQuery.parse(req.query);
    const list = await services.reviews.list([status], limit, cursor);
    res.json({
      data: await Promise.all(
        list.map(async (offering) => {
          const [view, business, owner] = await Promise.all([
            describeOffering(services, offering),
            services.businesses.find(offering.ownerId),
            services.identity.getUser(offering.ownerId),
          ]);
          return {
            ...view,
            business: {
              ownerId: offering.ownerId,
              name: business?.name ?? null,
              ownerName: owner?.fullName ?? null,
            },
          };
        }),
      ),
      nextCursor: nextCursor(list, limit, (offering) => offering.updatedAt),
    });
  });

  router.post('/services/:id/return', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { note } = schema.adminDecisionSchema.parse(req.body);
    const offering = await services.reviews.returnForChanges(currentAuth(req).userId, id, note);
    res.json({ data: await describeOffering(services, offering) });
  });

  router.post('/services/:id/reject', async (req, res) => {
    const { id } = schema.idParam.parse(req.params);
    const { note } = schema.adminDecisionSchema.parse(req.body);
    const offering = await services.reviews.reject(currentAuth(req).userId, id, note);
    res.json({ data: await describeOffering(services, offering) });
  });

  return router;
}
