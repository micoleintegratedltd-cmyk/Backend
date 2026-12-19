import type { Clock } from '../../../shared/kernel/index.js';
import type { CheckoutProduct, ProductsApi } from '../../products/index.js';
import { cartFull, notEnoughStock, notOnSale, tooMany } from '../domain/errors.js';
import { MAX_CART_LINES, MAX_QUANTITY } from '../domain/order.js';
import type { CartLine, CartRepository } from '../domain/repositories.js';

export interface CartEntry {
  line: CartLine;
  product: CheckoutProduct | null;
}

// The customer's cart. It keeps products even when they go off sale, and says so, so nothing disappears.
export class CartService {
  constructor(private readonly deps: { cart: CartRepository; products: ProductsApi; clock: Clock }) {}

  async entries(customerId: string): Promise<CartEntry[]> {
    const lines = await this.deps.cart.list(customerId);
    const products = new Map(
      (await this.deps.products.forCheckout(lines.map((l) => l.productId))).map((p) => [p.id, p]),
    );
    return lines.map((line) => ({ line, product: products.get(line.productId) ?? null }));
  }

  // Sets how many of a product are in the cart. It must be on sale, with enough in stock.
  async set(customerId: string, productId: string, quantity: number): Promise<void> {
    const { cart, products, clock } = this.deps;
    if (quantity > MAX_QUANTITY) throw tooMany();
    const [product] = await products.forCheckout([productId]);
    if (!product?.onSale) throw notOnSale(product?.name ?? 'This product');
    if (quantity > product.stock) throw notEnoughStock(product.name, product.stock);
    const lines = await cart.list(customerId);
    if (!lines.some((l) => l.productId === productId) && lines.length >= MAX_CART_LINES) throw cartFull();
    await cart.set(customerId, productId, quantity, clock.now());
  }

  remove(customerId: string, productId: string): Promise<void> {
    return this.deps.cart.remove(customerId, [productId]);
  }
}
