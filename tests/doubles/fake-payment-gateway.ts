import { createHmac } from 'node:crypto';
import type {
  Bank,
  CheckoutRequest,
  GatewayNotice,
  PaymentGateway,
  PayoutRequest,
  PayoutResult,
} from '../../src/modules/payments/index.js';
import { ServiceUnavailableError } from '../../src/shared/kernel/index.js';

const SECRET = 'payaza-test-secret';

// A stand-in for Payaza. Tests mark checkouts as paid, decide how payouts and refunds go, and sign webhooks.
export class FakePaymentGateway implements PaymentGateway {
  readonly paid = new Map<string, number>();
  readonly accounts = new Map<string, string>();
  readonly payouts: PayoutRequest[] = [];
  readonly payoutStatuses = new Map<string, 'processing' | 'succeeded' | 'failed' | 'not_found'>();
  readonly refunds: { transactionReference: string; amountKobo: number }[] = [];
  nextPayoutResults: PayoutResult[] = [];
  refundsWork = true;
  banksWork = true;

  constructor() {
    this.clear();
  }

  static sign(body: string): string {
    return createHmac('sha512', SECRET).update(body).digest('base64');
  }

  clear(): void {
    this.paid.clear();
    this.accounts.clear();
    this.accounts.set('057:0123456789', 'SEUN BADMUS');
    this.accounts.set('058:0987654321', 'AMAKA EZE');
    this.accounts.set('058:9900482155', 'ASKMICO ESCROW LTD');
    this.accounts.set('000014:0690000031', 'TOLU ADE');
    this.payouts.length = 0;
    this.payoutStatuses.clear();
    this.refunds.length = 0;
    this.nextPayoutResults = [];
    this.refundsWork = true;
    this.banksWork = true;
  }

  // Marks a checkout as paid, as if the customer finished it on Payaza.
  pay(reference: string, amountKobo: number): void {
    this.paid.set(reference, amountKobo);
  }

  checkout(request: CheckoutRequest) {
    return {
      provider: 'payaza' as const,
      checkoutUrl: `https://payment.payaza.test/?${new URLSearchParams({ transaction_reference: request.reference, redirect_url: request.returnUrl }).toString()}`,
      merchantKey: 'PZ78-PKTEST-FAKE',
      connectionMode: 'Test' as const,
      currency: 'NGN' as const,
      amount: request.amountKobo / 100,
    };
  }

  findCollection(reference: string) {
    const amount = this.paid.get(reference);
    return Promise.resolve(
      amount === undefined
        ? { status: 'pending' as const, amountKobo: null, providerReference: null, channel: null }
        : {
            status: 'succeeded' as const,
            amountKobo: amount,
            providerReference: `PZ-${reference}`,
            channel: 'Card',
          },
    );
  }

  verifyNotice(rawBody: Buffer, signature: string | undefined): boolean {
    return signature === FakePaymentGateway.sign(rawBody.toString('utf8'));
  }

  readNotice(body: unknown): GatewayNotice {
    const data = body as Record<string, unknown>;
    if (data['transaction_status'] === 'NIP_SUCCESS' || data['transaction_status'] === 'NIP_FAILURE') {
      return {
        kind: 'payout',
        reference: String(data['transaction_reference']),
        status: data['transaction_status'] === 'NIP_SUCCESS' ? 'succeeded' : 'failed',
        message: null,
      };
    }
    if (data['transaction_status'] === 'Funds Received') {
      return {
        kind: 'collection',
        reference: String(data['merchant_reference']),
        status: 'succeeded',
        amountKobo: Math.round(Number(data['amount_received']) * 100),
        channel: 'VirtualAccount',
        providerReference: 'PZ-WEBHOOK',
      };
    }
    return { kind: 'unknown' };
  }

  listBanks(): Promise<Bank[]> {
    if (!this.banksWork) {
      return Promise.reject(new ServiceUnavailableError('payment_partner_unavailable', 'Payaza is down.'));
    }
    return Promise.resolve([
      { code: '058', name: 'GTBank' },
      { code: '057', name: 'Zenith Bank' },
    ]);
  }

  lookupAccount(bankCode: string, accountNumber: string) {
    const name = this.accounts.get(`${bankCode}:${accountNumber}`);
    return Promise.resolve(name ? { accountName: name } : null);
  }

  sendPayout(request: PayoutRequest): Promise<PayoutResult> {
    this.payouts.push(request);
    return Promise.resolve(this.nextPayoutResults.shift() ?? { status: 'processing' });
  }

  payoutStatus(reference: string) {
    return Promise.resolve(this.payoutStatuses.get(reference) ?? ('processing' as const));
  }

  refundCard(request: { transactionReference: string; amountKobo: number; reason: string }) {
    this.refunds.push({ transactionReference: request.transactionReference, amountKobo: request.amountKobo });
    return Promise.resolve(
      this.refundsWork ? { ok: true as const } : { ok: false as const, reason: 'Not a card payment.' },
    );
  }
}
