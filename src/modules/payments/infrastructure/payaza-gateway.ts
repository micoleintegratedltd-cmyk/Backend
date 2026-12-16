import { createHmac, timingSafeEqual } from 'node:crypto';
import { KOBO_PER_NAIRA, ServiceUnavailableError, type Kobo } from '../../../shared/kernel/index.js';
import type {
  Bank,
  CheckoutRequest,
  CheckoutSettings,
  CollectionResult,
  GatewayNotice,
  PaymentGateway,
  PayoutRequest,
  PayoutResult,
} from '../application/ports.js';

export interface PayazaConfig {
  publicKey: string;
  secretKey: string;
  mode: 'test' | 'live';
  baseUrl: string;
  // The Payaza account payouts are sent from, and its 6-digit transfer PIN. Payouts stay queued without them.
  accountReference: string | null;
  transactionPin: string | null;
  // Payaza's docs don't say whether amounts are naira or kobo. The smoke script settles it.
  amountUnit: 'naira' | 'kobo';
  senderName: string;
}

const TIMEOUT_MS = 15_000;
const PAYMENT_PAGE = 'https://payment.payaza.africa/';

const partnerUnavailable = () =>
  new ServiceUnavailableError(
    'payment_partner_unavailable',
    'Our payment partner is not accepting requests right now. Try again later.',
  );

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const number = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

// Payaza puts its reason in different places depending on the API.
const payazaReason = (body: Json): string | null => {
  const content = record(body['response_content']);
  const data = record(body['data']);
  return (
    text(content['response_description']) ??
    text(body['response_message']) ??
    text(data['debugMessage']) ??
    text(data['message']) ??
    text(body['message'])
  );
};

// Talks to Payaza's REST API. Docs: https://docs.payaza.africa
export class PayazaGateway implements PaymentGateway {
  constructor(private readonly config: PayazaConfig) {}

  // Payaza's payment page takes everything in the link. redirect_url has to be the last parameter.
  checkout(request: CheckoutRequest): CheckoutSettings {
    const connectionMode = this.config.mode === 'live' ? 'Live' : 'Test';
    const amount = this.toPayaza(request.amountKobo);
    const { customer } = request;
    const query = new URLSearchParams({
      merchant_key: this.config.publicKey,
      connection_mode: connectionMode,
      checkout_amount: String(amount),
      currency_code: 'NGN',
      country_code: 'NGA',
      email_address: customer.email ?? '',
      first_name: customer.firstName,
      last_name: customer.lastName,
      phone_number: (customer.phone ?? '').replace(/^\+/, ''),
      transaction_reference: request.reference,
      redirect_url: request.returnUrl,
    });
    return {
      provider: 'payaza',
      checkoutUrl: `${PAYMENT_PAGE}?${query.toString()}`,
      merchantKey: this.config.publicKey,
      connectionMode,
      currency: 'NGN',
      amount,
    };
  }

  async findCollection(reference: string): Promise<CollectionResult> {
    const url = `/merchant-collection/transfer_notification_controller/merchant/transaction-query?merchant_reference=${encodeURIComponent(reference)}`;
    const { status, body } = await this.request('GET', url);
    const data = record(body['data']);
    if (status === 404 || !body['data']) {
      return { status: 'not_found', amountKobo: null, providerReference: null, channel: null };
    }
    const state = text(data['transaction_status'])?.toLowerCase();
    const amount = number(data['amount_received']);
    return {
      status: state === 'completed' ? 'succeeded' : state === 'failed' ? 'failed' : 'pending',
      amountKobo: amount === null ? null : this.fromPayaza(amount),
      providerReference: text(data['transaction_reference']),
      channel: text(data['transaction_type']),
    };
  }

  // Payaza signs the raw body with HMAC-SHA512 using the secret key and sends it Base64-encoded.
  verifyNotice(rawBody: Buffer, signature: string | undefined): boolean {
    if (!signature) return false;
    const expected = createHmac('sha512', this.config.secretKey).update(rawBody).digest();
    const given = Buffer.from(signature, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  readNotice(body: unknown): GatewayNotice {
    const data = record(body);
    const status = text(data['transaction_status']);
    if (status === 'NIP_SUCCESS' || status === 'NIP_FAILURE') {
      const reference = text(data['transaction_reference']);
      if (!reference) return { kind: 'unknown' };
      return {
        kind: 'payout',
        reference,
        status: status === 'NIP_SUCCESS' ? 'succeeded' : 'failed',
        message: text(data['response_message']),
      };
    }
    const reference = text(data['merchant_reference']) ?? text(data['transaction_reference']);
    const outcome = status ?? text(data['status']);
    if (!reference || !outcome) return { kind: 'unknown' };
    const succeeded = outcome === 'Funds Received' || outcome === 'Completed';
    const failed = outcome === 'Transaction Failed' || outcome === 'Failed';
    if (!succeeded && !failed) return { kind: 'unknown' };
    const amount = number(data['amount_received']);
    return {
      kind: 'collection',
      reference,
      status: succeeded ? 'succeeded' : 'failed',
      amountKobo: amount === null ? null : this.fromPayaza(amount),
      channel: text(data['channel']),
      providerReference: text(data['transaction_reference']),
    };
  }

  // Payaza's own list of banks it can pay into.
  async listBanks(): Promise<Bank[]> {
    const { status, body } = await this.request(
      'GET',
      '/payaza-account/api/v1/mainaccounts/merchant/banks/NGN',
    );
    const list = status === 200 && Array.isArray(body['data']) ? body['data'] : [];
    const banks = list.flatMap((item) => {
      const bank = record(item);
      const code = text(bank['code']);
      const name = text(bank['name']);
      return code && name && bank['active'] !== false ? [{ code, name }] : [];
    });
    if (banks.length === 0) throw partnerUnavailable();
    return banks;
  }

  async lookupAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string } | null> {
    const { body } = await this.request(
      'POST',
      '/payaza-account/api/v1/mainaccounts/merchant/provider/enquiry',
      {
        service_payload: { currency: 'NGN', bank_code: bankCode, account_number: accountNumber },
      },
    );
    const name = text(record(body['response_content'])['account_name']);
    return name ? { accountName: name } : null;
  }

  async sendPayout(payout: PayoutRequest): Promise<PayoutResult> {
    const { accountReference, transactionPin } = this.config;
    if (!accountReference || !transactionPin) {
      return { status: 'failed', reason: 'Payouts are not set up with Payaza yet.' };
    }
    const amount = this.toPayaza(payout.amountKobo);
    const { status, body } = await this.request('POST', '/payout-receptor/payout', {
      transaction_type: 'nuban',
      service_payload: {
        payout_amount: amount,
        transaction_pin: Number(transactionPin),
        account_reference: accountReference,
        currency: 'NGN',
        country: 'NGA',
        payout_beneficiaries: [
          {
            credit_amount: amount,
            account_number: payout.accountNumber,
            account_name: payout.accountName,
            bank_code: payout.bankCode,
            narration: payout.narration,
            transaction_reference: payout.reference,
            sender: { sender_name: this.config.senderName },
          },
        ],
      },
    });
    const content = record(body['response_content']);
    const initiated = text(content['response_status']) === 'TRANSACTION_INITIATED';
    if (status < 300 && (initiated || body['response_code'] === 200)) return { status: 'processing' };
    const reason = payazaReason(body) ?? `Payaza answered ${status}.`;
    return status >= 500 ? { status: 'unknown', reason } : { status: 'failed', reason };
  }

  async payoutStatus(reference: string) {
    const { status, body } = await this.request(
      'GET',
      `/payaza-account/api/v1/mainaccounts/merchant/transaction/${encodeURIComponent(reference)}`,
    );
    if (status === 404 || !body['data']) return 'not_found' as const;
    const state = text(record(body['data'])['transactionStatus']);
    if (state === 'NIP_SUCCESS') return 'succeeded' as const;
    if (state === 'NIP_FAILURE') return 'failed' as const;
    return 'processing' as const;
  }

  async refundCard(request: { transactionReference: string; amountKobo: Kobo; reason: string }) {
    const { body } = await this.request('POST', '/refund-chargeback/refund/merchant/api/refund', {
      transaction_reference: request.transactionReference,
      refund_amount: this.toPayaza(request.amountKobo),
      refund_reason: request.reason,
    });
    const data = record(body['data']);
    if (data['successful'] === true || text(data['status']) === 'SUCCESS') return { ok: true as const };
    return { ok: false as const, reason: payazaReason(body) ?? 'Refund refused.' };
  }

  private toPayaza(amountKobo: Kobo): number {
    return this.config.amountUnit === 'naira' ? amountKobo / KOBO_PER_NAIRA : amountKobo;
  }

  private fromPayaza(amount: number): Kobo {
    return Math.round(this.config.amountUnit === 'naira' ? amount * KOBO_PER_NAIRA : amount);
  }

  // The Authorization header carries the API key Base64-encoded, with "Payaza" in front instead of "Bearer".
  private async request(method: 'GET' | 'POST', path: string, payload?: unknown) {
    const response = await fetch(`${this.config.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Payaza ${Buffer.from(this.config.publicKey).toString('base64')}`,
        'X-TenantID': this.config.mode,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // A refused key means our Payaza setup is wrong, not the request, so nothing should be retried.
    if (response.status === 401 || response.status === 403) throw partnerUnavailable();
    const body = record(await response.json().catch(() => ({})));
    return { status: response.status, body };
  }
}
