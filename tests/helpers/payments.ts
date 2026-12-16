import { FakePaymentGateway } from '../doubles/fake-payment-gateway.js';
import { PDF } from '../doubles/in-memory-object-storage.js';
import type { Harness } from './harness.js';
import { bearer, type SignedInUser } from './identity.js';

// Sends a Payaza webhook with a valid signature.
export function payazaWebhook(h: Harness, body: Record<string, unknown>) {
  const raw = JSON.stringify(body);
  return h.http
    .post('/api/v1/webhooks/payaza')
    .set('Content-Type', 'application/json')
    .set('x-payaza-signature', FakePaymentGateway.sign(raw))
    .send(raw);
}

// Pays a payment through the checkout, the way the app does: open checkout, pay on Payaza, then verify.
export async function payByCheckout(h: Harness, user: SignedInUser, paymentId: string) {
  const checkout = await h.http
    .post(`/api/v1/payments/${paymentId}/checkout`)
    .set(bearer(user.accessToken))
    .expect(200);
  h.payaza.pay(checkout.body.data.reference, Math.round(checkout.body.data.amount * 100));
  return h.http.post(`/api/v1/payments/${paymentId}/verify`).set(bearer(user.accessToken)).expect(200);
}

// Has an admin set AskMico's escrow account (GTBank 9900482155), which switches bank transfer on.
export async function setEscrowAccount(h: Harness, admin: SignedInUser) {
  await h.http
    .put('/api/v1/admin/payments/escrow-account')
    .set(bearer(admin.accessToken))
    .send({ bankCode: '058', accountNumber: '9900482155' })
    .expect(200);
}

// Uploads a receipt and submits it for a bank transfer payment.
export async function submitTransfer(h: Harness, user: SignedInUser, paymentId: string) {
  const ticket = await h.http
    .post('/api/v1/payments/receipts/upload')
    .set(bearer(user.accessToken))
    .send({ contentType: 'application/pdf', size: PDF.length })
    .expect(201);
  h.storage.put(ticket.body.data.key, PDF, 'application/pdf');
  return h.http
    .post(`/api/v1/payments/${paymentId}/bank-transfer`)
    .set(bearer(user.accessToken))
    .send({ receiptKey: ticket.body.data.key });
}

// Saves the fake Payaza account 057/0123456789 as the user's payout account.
export function addBankAccount(
  h: Harness,
  user: SignedInUser,
  bankCode = '057',
  accountNumber = '0123456789',
) {
  return h.http
    .put('/api/v1/banking/account')
    .set(bearer(user.accessToken))
    .send({ bankCode, accountNumber })
    .expect(200);
}
