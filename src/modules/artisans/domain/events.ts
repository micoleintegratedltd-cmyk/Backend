declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something on the artisan's public listing changed, so discovery needs to refresh its copy.
    'artisans.listing_changed': { userId: string };
    // Smile ID came back with a result for an identity check.
    'artisans.kyc_completed': {
      userId: string;
      checkId: string;
      status: 'clear' | 'attention' | 'block' | 'error';
    };
  }
}

export {};
