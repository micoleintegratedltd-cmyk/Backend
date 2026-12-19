import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createVerificationServices, type VerificationDependencies } from './application/services.js';
import { adminVerificationRoutes, applicantRoutes, officerRoutes } from './http/routes.js';
import './domain/events.js';

export { CASE_DOCUMENT_UPLOAD } from './application/applicant-service.js';
export { EVIDENCE_UPLOAD } from './application/officer-service.js';
export { distanceKm, pickOfficer, type FieldOfficer } from './domain/officer.js';

export interface VerificationModule {
  routes: RouteMount[];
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
