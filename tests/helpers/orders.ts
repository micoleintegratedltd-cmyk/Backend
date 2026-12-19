import type { Harness } from './harness.js';
import { bearer, type SignedInUser } from './identity.js';
import { payByCheckout } from './payments.js';

// The customer's saved home address.
export async function homeAddress(h: Harness, customer: SignedInUser): Promise<string> {
  const res = await h.http
    .get('/api/v1/customers/me/addresses')
    .set(bearer(customer.accessToken))
    .expect(200);
  return (res.body.data as { id: string }[])[0]!.id;
}

export async function addToCart(h: Harness, customer: SignedInUser, productId: string, quantity = 1) {
  return h.http
    .post('/api/v1/cart')
    .set(bearer(customer.accessToken))
    .send({ productId, quantity })
    .expect(201);
}

// Checks out one store's part of the cart for delivery to the customer's home, unless told otherwise.
export async function checkout(
  h: Harness,
  customer: SignedInUser,
  vendorId: string,
  body: Record<string, unknown> = {},
  status = 201,
) {
  const addressId = body['fulfilment'] === 'pickup' ? null : await homeAddress(h, customer);
  return h.http
    .post('/api/v1/cart/checkout')
    .set(bearer(customer.accessToken))
    .send({ vendorId, fulfilment: 'standard', addressId, ...body })
    .expect(status);
}

// Puts a product in the cart, checks out and pays. Returns the order.
export async function paidOrder(
  h: Harness,
  customer: SignedInUser,
  vendorId: string,
  productId: string,
  quantity = 2,
  body: Record<string, unknown> = {},
) {
  await addToCart(h, customer, productId, quantity);
  const order = (await checkout(h, customer, vendorId, body)).body.data as { id: string; paymentId: string };
  await payByCheckout(h, customer, order.paymentId);
  return order.id;
}

export const vendorAct = (
  h: Harness,
  vendor: SignedInUser,
  orderId: string,
  path: string,
  body: object = {},
) => h.http.post(`/api/v1/vendors/me/orders/${orderId}/${path}`).set(bearer(vendor.accessToken)).send(body);

// An order as the API returns it. Tests check its fields loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OrderView = Record<string, any>;

export const customerOrder = async (h: Harness, customer: SignedInUser, orderId: string) =>
  (await h.http.get(`/api/v1/orders/${orderId}`).set(bearer(customer.accessToken)).expect(200)).body
    .data as OrderView;
