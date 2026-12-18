declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something on the business's public page changed, so discovery needs to refresh its copy.
    'businesses.listing_changed': { ownerId: string };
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
