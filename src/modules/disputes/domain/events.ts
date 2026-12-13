declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // A customer opened a dispute or sent an extra-money report.
    'disputes.opened': {
      caseId: string;
      kind: 'dispute' | 'extra_money';
      jobId: string;
      customerId: string;
      providerId: string;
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
