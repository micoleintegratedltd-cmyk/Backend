declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // A project went out to these artisans.
    'projects.requests_sent': { projectId: string; customerId: string; title: string; providerIds: string[] };
    // An artisan turned a request down. The customer isn't told why.
    'projects.request_declined': { projectId: string; customerId: string; providerId: string; title: string };
    // The customer cancelled the project. A handler can throw to stop it, for example when money is held.
    'projects.cancelled': { projectId: string; customerId: string };
  }
}

export {};
