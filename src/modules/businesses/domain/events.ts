declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something on the business's public page changed, so discovery needs to refresh its copy.
    'businesses.listing_changed': { ownerId: string };
    // A verified business changed its name or address, so its verified badge is gone until it is checked
    // again.
    'businesses.reverification_needed': { ownerId: string };
    // Admin returned a live service for changes, or rejected it.
    'businesses.service_reviewed': {
      ownerId: string;
      serviceId: string;
      title: string;
      decision: 'returned' | 'rejected';
      note: string;
    };
  }
}

export {};
