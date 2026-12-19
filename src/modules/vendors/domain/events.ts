declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // A verified vendor changed its name or store address, so it must be checked again.
    'vendors.reverification_needed': { ownerId: string };
    // The store went live or offline, or lost or gained its verified badge.
    'vendors.store_changed': { ownerId: string };
  }
}

export {};
