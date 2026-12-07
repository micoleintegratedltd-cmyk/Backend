import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createArtisanServices, type ArtisansDependencies } from './application/services.js';
import { artisanProfileRoutes } from './http/routes.js';
import './domain/events.js';

export interface ArtisansModule {
  routes: RouteMount[];
}

export function createArtisansModule(deps: ArtisansDependencies & { guards: AuthGuards }): ArtisansModule {
  const services = createArtisanServices(deps);
  return {
    routes: [{ path: '/artisans/me', router: artisanProfileRoutes(services, deps.guards) }],
  };
}
