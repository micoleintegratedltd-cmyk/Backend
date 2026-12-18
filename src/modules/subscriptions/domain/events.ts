declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something changed on a business's premium plan that the owner should hear about.
    'subscriptions.activity': {
      ownerId: string;
      type:
        | 'activated'
        | 'renewed'
        | 'renewal_due'
        | 'grace_started'
        | 'lapsed'
        | 'cancelled'
        | 'resumed'
        | 'manager_assigned';
      plan: 'premium' | 'plus';
      paymentId?: string | null;
      amountKobo?: number;
      // When the period ends, the renewal is due or the grace period runs out.
      at?: Date | null;
      managerId?: string | null;
    };
  }
}

export {};
