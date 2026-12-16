import type { Kobo } from '../../../shared/kernel/index.js';

export interface Bank {
  code: string;
  name: string;
}

// Another source of the bank list, used when the payment partner's own list fails.
export interface BankDirectory {
  listBanks(): Promise<Bank[]>;
}

// What Payaza says about a payment we asked it to collect.
export interface CollectionResult {
  status: 'succeeded' | 'failed' | 'pending' | 'not_found';
  amountKobo: Kobo | null;
  providerReference: string | null;
  channel: string | null;
}

export type GatewayNotice =
  | {
      kind: 'collection';
      reference: string;
      status: 'succeeded' | 'failed';
      amountKobo: Kobo | null;
      channel: string | null;
      providerReference: string | null;
    }
  | { kind: 'payout'; reference: string; status: 'succeeded' | 'failed'; message: string | null }
  | { kind: 'unknown' };

export interface PayoutRequest {
  reference: string;
  amountKobo: Kobo;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  narration: string;
}

export type PayoutResult =
  | { status: 'processing' | 'succeeded' }
  | { status: 'failed'; reason: string }
  // We couldn't tell whether the transfer was accepted, so we check its status later.
  | { status: 'unknown'; reason: string };

export interface CheckoutRequest {
  amountKobo: Kobo;
  reference: string;
  customer: { email: string | null; firstName: string; lastName: string; phone: string | null };
  // Where Payaza sends the customer back to after paying.
  returnUrl: string;
}

// How the customer pays: checkoutUrl is Payaza's own payment page to send them to. The other fields open the
// same checkout as a popup with Payaza's web SDK instead.
export interface CheckoutSettings {
  provider: 'payaza';
  checkoutUrl: string;
  merchantKey: string;
  connectionMode: 'Test' | 'Live';
  currency: 'NGN';
  amount: number;
}

// The payment partner. Payaza is the real one; tests use a fake.
export interface PaymentGateway {
  checkout(request: CheckoutRequest): CheckoutSettings;
  findCollection(reference: string): Promise<CollectionResult>;
  // Checks the webhook signature against the exact bytes we received.
  verifyNotice(rawBody: Buffer, signature: string | undefined): boolean;
  readNotice(body: unknown): GatewayNotice;
  listBanks(): Promise<Bank[]>;
  lookupAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null>;
  sendPayout(request: PayoutRequest): Promise<PayoutResult>;
  payoutStatus(reference: string): Promise<'processing' | 'succeeded' | 'failed' | 'not_found'>;
  refundCard(request: {
    transactionReference: string;
    amountKobo: Kobo;
    reason: string;
  }): Promise<{ ok: true } | { ok: false; reason: string }>;
}
