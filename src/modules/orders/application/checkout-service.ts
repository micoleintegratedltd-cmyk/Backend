import type { CustomersApi } from '../../customers/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import { vatInside } from '../../../shared/kernel/index.js';
import {
  addressRequired,
  noPickup,
  noSameDay,
  notEnoughStock,
  nothingToCheckOut,
  notOnSale,
  outsideDeliveryArea,
  tooManyUnpaid,
} from '../domain/errors.js';
import {
  HOLD_MINUTES,
  MAX_UNPAID_ORDERS,
  orderReference,
  sameArea,
  type Fulfilment,
  type Order,
} from '../domain/order.js';
import type { CartRepository } from '../domain/repositories.js';
import type { CartService } from './cart-service.js';
import type { OrderSteps, OrdersContext } from './order-steps.js';

const MINUTE_MS = 60 * 1000;

export interface DeliveryAddress {
  line: string;
  landmark: string | null;
  area: string;
  state: string;
}

export interface CheckoutInput {
  vendorId: string;
  fulfilment: Fulfilment;
  // A customer's saved address, or an address typed in at checkout. Providers always type theirs in.
  addressId: string | null;
  address: DeliveryAddress | null;
  receiverName: string | null;
  receiverPhone: string | null;
  note: string | null;
}

// Turns one store's part of the cart into an order: works out delivery, holds the stock and asks for payment.
// The cart stays as it is until the payment arrives.
export class CheckoutService {
  constructor(
    private readonly ctx: OrdersContext & {
      cart: CartRepository;
      customers: CustomersApi;
      vendors: VendorsApi;
    },
    private readonly carts: CartService,
    private readonly steps: OrderSteps,
  ) {}

  async checkout(customerId: string, input: CheckoutInput): Promise<Order> {
    const { db, orders, products, payments, clock } = this.ctx;
    if ((await orders.countForCustomer(customerId, 'awaiting_payment')) >= MAX_UNPAID_ORDERS)
      throw tooManyUnpaid();
    const lines = (await this.carts.entries(customerId)).filter(
      (e) => e.product?.vendorId === input.vendorId,
    );
    if (lines.length === 0) throw nothingToCheckOut();
    // Each line must still be on sale, priced and in stock; it is copied into the order as it is now.
    const items = lines.map(({ line, product }) => {
      if (!product?.onSale || product.priceKobo === null) throw notOnSale(product?.name ?? 'A product');
      if (line.quantity > product.stock) throw notEnoughStock(product.name, product.stock);
      return {
        productId: product.id,
        name: product.name,
        sku: product.sku,
        imageKey: product.coverKey,
        unitKobo: product.priceKobo,
        quantity: line.quantity,
      };
    });
    const delivery = await this.delivery(customerId, input);
    const itemsKobo = items.reduce((sum, item) => sum + item.unitKobo * item.quantity, 0);
    const totalKobo = itemsKobo + delivery.feeKobo;
    const now = clock.now();

    return db.transaction(async () => {
      const order = await orders.create({
        customerId,
        vendorId: input.vendorId,
        fulfilment: input.fulfilment,
        itemsKobo,
        deliveryKobo: delivery.feeKobo,
        totalKobo,
        vatKobo: delivery.vatRegistered ? vatInside(totalKobo) : 0,
        deliveryArea: delivery.area,
        address: delivery.address,
        receiverName: input.receiverName,
        receiverPhone: input.receiverPhone,
        note: input.note,
        holdUntil: new Date(now.getTime() + HOLD_MINUTES * MINUTE_MS),
        createdAt: now,
        items,
      });
      await products.reserve(items.map((item) => ({ productId: item.productId, quantity: item.quantity })));
      const payment = await payments.requestForOrder({
        orderId: order.id,
        payerId: customerId,
        amountKobo: order.totalKobo,
        description: `Order ${orderReference(order)}`,
      });
      const placed = await orders.update(order.id, { paymentId: payment.id });
      await this.steps.log(placed, { actor: 'customer', actorId: customerId, type: 'order_placed' });
      return placed;
    });
  }

  // Pickup is free. Delivery goes to an address inside the store's areas, at the store's fee.
  private async delivery(buyerId: string, input: CheckoutInput) {
    const store = await this.ctx.vendors.delivery(input.vendorId);
    if (!store) throw notOnSale('This store');
    const { vatRegistered } = store;
    if (input.fulfilment === 'pickup') {
      if (!store.offersPickup) throw noPickup();
      return { feeKobo: 0, area: null, address: null, vatRegistered };
    }
    const address = input.addressId
      ? await this.ctx.customers.getAddress(buyerId, input.addressId)
      : input.address;
    if (!address) throw addressRequired();
    if (!store.areas.some((area) => sameArea(area, address.area))) throw outsideDeliveryArea();
    const fee = input.fulfilment === 'same_day' ? store.sameDayFeeKobo : store.standardFeeKobo;
    if (fee === null) throw input.fulfilment === 'same_day' ? noSameDay() : outsideDeliveryArea();
    const line = [address.line, address.landmark, address.area, address.state].filter(Boolean).join(', ');
    return { feeKobo: fee, area: address.area, address: line, vatRegistered };
  }
}
