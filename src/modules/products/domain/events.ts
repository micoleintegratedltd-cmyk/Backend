declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Admin approved or rejected a product the vendor sent for review.
    'products.reviewed': {
      vendorId: string;
      productId: string;
      name: string;
      decision: 'approved' | 'rejected';
      note: string | null;
    };
    // A product's stock fell to its low-stock alert level, or ran out.
    'products.stock_alert': {
      vendorId: string;
      productId: string;
      name: string;
      stock: number;
      level: 'low' | 'out';
    };
  }
}

export {};
