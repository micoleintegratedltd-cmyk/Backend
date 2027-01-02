import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createVerificationServices, type VerificationDependencies } from './application/services.js';
import { adminVerificationRoutes, applicantRoutes, officerRoutes } from './http/routes.js';
import './domain/events.js';

export { CASE_DOCUMENT_UPLOAD } from './application/applicant-service.js';
export { EVIDENCE_UPLOAD } from './application/officer-service.js';
export { distanceKm, pickOfficer, type FieldOfficer } from './domain/officer.js';

export interface VerificationApi {
  // ID number fingerprints on cases changed since the given time (all of them for null), and whose cases
  // carry each one. They match the fingerprints of artisans' NINs.
  idNumberKeys(since: Date | null): Promise<string[]>;
  idNumberHolders(keys: string[]): Promise<{ key: string; userId: string }[]>;
}

export interface VerificationModule {
  routes: RouteMount[];
  api: VerificationApi;
  // Closes cases whose correction window ran out.
  sweep(): Promise<void>;
}

export function createVerificationModule(
  deps: VerificationDependencies & { guards: AuthGuards },
): VerificationModule {
  const services = createVerificationServices(deps);
  const { events } = deps;
  events.subscribe('artisans.application_submitted', ({ userId }) =>
    services.decisions.artisanSubmitted(userId),
  );
  events.subscribe('artisans.application_reviewed', ({ userId, reviewerId, decision, reason }) =>
    services.decisions.artisanReviewed(userId, reviewerId, decision, reason),
  );
  events.subscribe('businesses.reverification_needed', ({ ownerId }) =>
    services.decisions.reverificationNeeded(ownerId),
  );
  events.subscribe('vendors.reverification_needed', ({ ownerId }) =>
    services.decisions.reverificationNeeded(ownerId),
  );

  return {
    api: {
      idNumberKeys: (since) => services.cases.idNumberKeys(since),
      idNumberHolders: (keys) => services.cases.idNumberHolders(keys),
    },
    sweep: async () => {
      await services.decisions.sweep();
    },
    routes: [
      { path: '/verification/me', router: applicantRoutes(services, deps.guards) },
      { path: '/admin/verification', router: adminVerificationRoutes(services, deps.guards) },
      { path: '/officer', router: officerRoutes(services, deps.guards) },
    ],
  };
}
