declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    /** Anything shown on the artisan's public listing changed; discovery re-projects it. */
    'artisans.listing_changed': { userId: string };
    /** Smile ID returned a verdict for an identity check. */
    'artisans.kyc_completed': {
      userId: string;
      checkId: string;
      status: 'clear' | 'attention' | 'block' | 'error';
    };
  }
}

export {};
