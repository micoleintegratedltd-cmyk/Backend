import { ConflictError, DomainRuleError, formatNaira } from '../../../shared/kernel/index.js';
import { MAX_CART_LINES, MAX_QUANTITY } from './order.js';

export const notOnSale = (name: string) =>
  new DomainRuleError('not_on_sale', `${name} isn't on sale right now. Remove it from your cart.`);

export const notEnoughStock = (name: string, stock: number) =>
  new DomainRuleError('not_enough_stock', `Only ${stock} of ${name} left. Lower the quantity.`);

export const tooManyUnpaid = () =>
  new DomainRuleError(
    'too_many_unpaid',
    'Pay or cancel your other orders waiting for payment before you check out again.',
  );

export const cartFull = () =>
  new DomainRuleError('cart_full', `Your cart can hold up to ${MAX_CART_LINES} products.`);

export const tooMany = () =>
  new DomainRuleError('quantity_limit', `You can buy up to ${MAX_QUANTITY} of one product.`);

export const nothingToCheckOut = () =>
  new DomainRuleError('cart_empty', "There's nothing from this store in your cart.");

export const noPickup = () =>
  new DomainRuleError('no_pickup', "This store doesn't offer pickup. Choose delivery.");

export const outsideDeliveryArea = () =>
  new DomainRuleError(
    'outside_delivery_area',
    "This store doesn't deliver to that address. Choose pickup or another address.",
  );

export const noSameDay = () =>
  new DomainRuleError('no_same_day', "This store doesn't offer same-day delivery.");

export const addressRequired = () =>
  new DomainRuleError('address_required', 'Choose one of your saved addresses for delivery.', [
    { path: 'addressId', message: 'Required for delivery.' },
  ]);

export const wrongOrderStatus = (doing: string) =>
  new ConflictError('order_status', `This order can't ${doing} right now.`);

export const wrongFulfilment = (doing: string) =>
  new ConflictError('order_fulfilment', `This order can't ${doing}: it isn't set up that way.`);

export const wrongIssueStatus = (doing: string) =>
  new ConflictError('issue_status', `This problem report can't ${doing} right now.`);

// A store's part refund must leave something in escrow; AskMico can decide to give all of it back.
export const refundTooLarge = (heldKobo: number, part: boolean) =>
  new DomainRuleError(
    'refund_too_large',
    part
      ? `A part refund must be less than the ${formatNaira(heldKobo)} held. Ask AskMico for a full refund.`
      : `Only ${formatNaira(heldKobo)} is held for this order.`,
  );

export const alreadyReviewed = () =>
  new ConflictError('already_reviewed', 'You already reviewed this order.');

export const notInOrder = () =>
  new DomainRuleError('not_in_order', 'You can only review products from this order.');
