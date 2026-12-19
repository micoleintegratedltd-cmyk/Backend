declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something happened on an order. Notifications and both timelines come from these.
    'orders.activity': {
      orderId: string;
      customerId: string;
      vendorId: string;
      type: string;
      data: Record<string, unknown>;
    };
  }
}

export {};
