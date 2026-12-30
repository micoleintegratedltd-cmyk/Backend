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
    // AskMico did something on a case that one person needs to hear about: an admin given the case, a side
    // asked for evidence by a date, or a provider contacted, warned or suspended over a report.
    'disputes.admin_action': {
      caseId: string;
      jobId: string;
      type: 'owner_assigned' | 'evidence_requested' | 'provider_contacted' | 'warned' | 'suspended';
      recipientId: string;
      as: 'customer' | 'provider';
      message: string | null;
      // When the evidence is due, or when the suspension ends.
      until: Date | null;
    };
  }
}

export {};
