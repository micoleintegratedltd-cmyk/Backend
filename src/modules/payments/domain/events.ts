declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // A customer's payment reached escrow.
    'payments.payment_received': {
      paymentId: string;
      jobId: string;
      payerId: string;
      purpose: 'deposit' | 'top_up';
      amountKobo: number;
    };
    // Less money arrived than was asked for. It is on its way back and a new request replaces the old one.
    'payments.payment_short': {
      paymentId: string;
      newPaymentId: string;
      jobId: string | null;
      invoiceId: string | null;
      orderId: string | null;
      payerId: string;
      expectedKobo: number;
      receivedKobo: number;
    };
    // A business paid a premium plan invoice in full. The money is AskMico's revenue.
    // A customer paid a shop order in full. The money is in the order's escrow.
    'payments.order_paid': { paymentId: string; orderId: string; payerId: string; amountKobo: number };
    'payments.invoice_paid': { paymentId: string; invoiceId: string; payerId: string; amountKobo: number };
    // Money reached a user's bank account or went back onto their card.
    'payments.money_sent': {
      id: string;
      channel: 'bank' | 'card';
      recipientId: string;
      purpose: 'earnings' | 'refund';
      jobId: string | null;
      amountKobo: number;
      bankName: string | null;
      lastFour: string | null;
    };
    // A payout failed for good and needs someone to look at it.
    'payments.payout_failed': { payoutId: string; recipientId: string; amountKobo: number; reason: string };
    // A user saved a new bank account for payouts.
    'payments.bank_account_changed': {
      userId: string;
      bankName: string;
      lastFour: string;
      replaced: boolean;
    };
  }
}

export {};
