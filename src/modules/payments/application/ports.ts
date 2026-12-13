import type { Kobo } from '../../../shared/kernel/index.js';

export interface Bank {
  code: string;
  name: string;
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

// What the checkout screen needs to open Payaza's payment window.
export interface CheckoutSettings {
  provider: 'payaza';
  merchantKey: string;
  connectionMode: 'Test' | 'Live';
  currency: 'NGN';
  amount: number;
}

// The payment partner. Payaza is the real one; tests use a fake.
export interface PaymentGateway {
  checkout(amountKobo: Kobo): CheckoutSettings;
  findCollection(reference: string): Promise<CollectionResult>;
  // Checks the webhook signature against the exact bytes we received.
  verifyNotice(rawBody: Buffer, signature: string | undefined): boolean;
  readNotice(body: unknown): GatewayNotice;
  listBanks(): Promise<Bank[]>;
  lookupAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null>;
  sendPayout(request: PayoutRequest): Promise<PayoutResult>;
  payoutStatus(reference: string): Promise<'processing' | 'succeeded' | 'failed' | 'not_found'>;
  refundCard(request: {
    paymentReference: string;
    amountKobo: Kobo;
    reason: string;
  }): Promise<{ ok: true } | { ok: false; reason: string }>;
}

// AskMico's own bank account that customers can transfer into.
export interface EscrowBankAccount {
  bankName: string;
  accountName: string;
  accountNumber: string;
}
