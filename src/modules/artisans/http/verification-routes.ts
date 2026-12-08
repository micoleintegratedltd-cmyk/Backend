import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { AuthGuards } from '../../identity/index.js';
import type { ArtisanServices } from '../application/services.js';
import { toKycView } from '../application/views.js';
import * as schema from './schemas.js';

// /artisans/me/verification: the artisan's private personal details.
export function verificationRoutes(services: ArtisanServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('artisan'));

  router.get('/', async (req, res) => {
    res.json({ data: await services.verification.get(currentAuth(req).userId) });
  });

  router.patch('/', async (req, res) => {
    const input = schema.verificationSchema.parse(req.body);
    res.json({ data: await services.verification.update(currentAuth(req).userId, input) });
  });

  return router;
}

// /artisans/me/kyc: start the Smile ID identity check and see how it went. It allows bigger request bodies
// because selfie frames are large.
export function kycRoutes(services: ArtisanServices, guards: AuthGuards): Router {
  const router = Router();
  router.use(guards.authenticate, guards.requireRole('artisan'));

  router.get('/', async (req, res) => {
    const check = await services.kyc.latest(currentAuth(req).userId);
    res.json({ data: check ? toKycView(check) : null });
  });

  router.post('/', async (req, res) => {
    const input = schema.kycSchema.parse(req.body);
    res.status(202).json({ data: toKycView(await services.kyc.start(currentAuth(req).userId, input)) });
  });

  return router;
}

// /webhooks: callbacks from outside providers. There is no user session here, so each one is checked by the
// provider's own signature.
export function webhookRoutes(services: ArtisanServices): Router {
  const router = Router();

  router.post('/smile-id', async (req, res) => {
    await services.kyc.handleWebhook(
      req.header('response-signature'),
      req.header('response-timestamp'),
      req.body,
    );
    res.json({ data: { received: true } });
  });

  return router;
}
