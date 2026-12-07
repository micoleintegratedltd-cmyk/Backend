import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createArtisanServices, type ArtisansDependencies } from './application/services.js';
import { adminArtisanRoutes, applicationRoutes, documentRoutes } from './http/application-routes.js';
import { artisanProfileRoutes } from './http/routes.js';
import { kycRoutes, verificationRoutes, webhookRoutes } from './http/verification-routes.js';
import './domain/events.js';

export type { KycProvider, BiometricKycRequest, KycJobState } from './application/ports.js';
export { SmileIdKycProvider, type SmileIdConfig } from './infrastructure/smile-id-kyc-provider.js';

export interface ArtisansModule {
  routes: RouteMount[];
}

export function createArtisansModule(deps: ArtisansDependencies & { guards: AuthGuards }): ArtisansModule {
  const services = createArtisanServices(deps);
  return {
    routes: [
      { path: '/artisans/me/kyc', router: kycRoutes(services, deps.guards), bodyLimit: '8mb' },
      { path: '/webhooks', router: webhookRoutes(services), bodyLimit: '1mb' },
      { path: '/artisans/me/verification', router: verificationRoutes(services, deps.guards) },
      { path: '/artisans/me/documents', router: documentRoutes(services, deps.guards) },
      { path: '/artisans/me/application', router: applicationRoutes(services, deps.guards) },
      { path: '/admin/artisans', router: adminArtisanRoutes(services, deps.guards) },
      { path: '/artisans/me', router: artisanProfileRoutes(services, deps.guards) },
    ],
  };
}
