declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    /** Anything shown on the artisan's public listing changed; discovery re-projects it. */
    'artisans.listing_changed': { userId: string };
  }
}

export {};
