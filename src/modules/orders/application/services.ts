import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { ProductsApi } from '../../products/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import type { OrderRepository } from '../domain/repositories.js';
import { PrismaCartRepository } from '../infrastructure/prisma-cart-repository.js';
import { PrismaOrderRepository } from '../infrastructure/prisma-order-repository.js';
import { CartService } from './cart-service.js';
import { CheckoutService } from './checkout-service.js';
import { OrderService } from './order-service.js';
import { OrderSteps } from './order-steps.js';

export interface OrdersDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  logger: Logger;
  identity: IdentityApi;
  customers: CustomersApi;
  vendors: VendorsApi;
  products: ProductsApi;
  payments: PaymentsApi;
}

export interface OrdersServices {
  identity: IdentityApi;
  vendors: VendorsApi;
  products: ProductsApi;
  orders: OrderRepository;
  carts: CartService;
  checkout: CheckoutService;
  lifecycle: OrderService;
}

export function createOrdersServices(deps: OrdersDependencies): OrdersServices {
  const { db, crypto, clock, events, logger, identity, customers, vendors, products, payments } = deps;
  const orders = new PrismaOrderRepository(db, crypto.cipher);
  const cart = new PrismaCartRepository(db);
  const context = { db, orders, products, payments, events, clock };
  const steps = new OrderSteps(context);
  const carts = new CartService({ cart, products, clock });
  return {
    identity,
    vendors,
    products,
    orders,
    carts,
    checkout: new CheckoutService({ ...context, cart, customers, vendors }, carts, steps),
    lifecycle: new OrderService({ ...context, cart, logger }, steps),
  };
}
