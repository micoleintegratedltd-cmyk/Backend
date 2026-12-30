declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // A customer or provider opened a dispute, or a customer sent an extra-money report.
    'disputes.opened': {
      caseId: string;
      kind: 'dispute' | 'extra_money';
      openedBy: 'customer' | 'provider';
      jobId: string;
      customerId: string;
      providerId: string;
    };
    // Whoever raised a case took it back.
    'disputes.withdrawn': {
      caseId: string;
      kind: 'dispute' | 'extra_money';
      jobId: string;
      customerId: string;
      providerId: string;
      openedBy: 'customer' | 'provider';
    };
    // AskMico decided a case.
    'disputes.decided': {
      caseId: string;
      kind: 'dispute' | 'extra_money';
      jobId: string;
      customerId: string;
      providerId: string;
      outcome: string;
    };
  }
}

export {};
