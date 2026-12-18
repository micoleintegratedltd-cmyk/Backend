import { liveBusiness, type BusinessSetup } from './businesses.js';
import type { Harness } from './harness.js';
import { bearer, type SignedInUser } from './identity.js';
import { payByCheckout } from './payments.js';
import { applyForVerification } from './verification.js';

// Builds a live business page and has admin approve its verification, so it can buy a premium plan.
export async function verifiedBusiness(h: Harness, admin: SignedInUser, setup: BusinessSetup = {}) {
  const business = await liveBusiness(h, setup);
  const caseId = await applyForVerification(h, business.owner);
  await h.http
    .post(`/api/v1/admin/verification/cases/${caseId}/decision`)
    .set(bearer(admin.accessToken))
    .send({ decision: 'approved' })
    .expect(200);
  return business;
}

// Raises the invoice for a plan and returns it, without paying.
export async function checkout(
  h: Harness,
  owner: SignedInUser,
  plan: 'premium' | 'plus',
  interval: 'monthly' | 'yearly' = 'monthly',
) {
  const res = await h.http
    .post('/api/v1/subscriptions/me/checkout')
    .set(bearer(owner.accessToken))
    .send({ plan, interval })
    .expect(201);
  return res.body.data as { id: string; paymentId: string; amountKobo: number; creditKobo: number };
}

// Buys a plan through Payaza's checkout, the way the app does.
export async function buyPlan(
  h: Harness,
  owner: SignedInUser,
  plan: 'premium' | 'plus',
  interval: 'monthly' | 'yearly' = 'monthly',
) {
  const invoice = await checkout(h, owner, plan, interval);
  await payByCheckout(h, owner, invoice.paymentId);
  return invoice;
}

// The plan screen as the API returns it. Tests check its fields loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PlanView = Record<string, any>;

// The business's plan screen.
export async function planOverview(h: Harness, owner: SignedInUser): Promise<PlanView> {
  const res = await h.http.get('/api/v1/subscriptions/me').set(bearer(owner.accessToken)).expect(200);
  return res.body.data as PlanView;
}
