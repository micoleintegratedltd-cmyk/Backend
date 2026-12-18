declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something on the artisan's public listing changed, so discovery needs to refresh its copy.
    'artisans.listing_changed': { userId: string };
    // The artisan sent their application for review, the first time or again after changes.
    'artisans.application_submitted': { userId: string };
    // Admin approved or rejected an application.
    'artisans.application_reviewed': {
      userId: string;
      reviewerId: string;
      decision: 'approved' | 'rejected';
      reason: string | null;
    };
    // Smile ID came back with a result for an identity check.
    'artisans.kyc_completed': {
      userId: string;
      checkId: string;
      status: 'clear' | 'attention' | 'block' | 'error';
    };
  }
}

export {};
