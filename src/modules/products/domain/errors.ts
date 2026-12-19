import { ConflictError, DomainRuleError } from '../../../shared/kernel/index.js';
import { MAX_IMAGES, MAX_PRODUCTS } from './product.js';

export const productIncomplete = (missing: string[]) =>
  new DomainRuleError(
    'product_incomplete',
    'Finish the product before you send it for review.',
    missing.map((path) => ({ path, message: 'Required.' })),
  );

export const wrongProductStatus = (doing: string) =>
  new ConflictError('product_status', `This product can't ${doing} right now.`);

export const skuTaken = () =>
  new ConflictError('sku_taken', 'Another of your products already uses this SKU.');

export const imagesFull = () =>
  new DomainRuleError('image_limit', `A product can have up to ${MAX_IMAGES} photos.`);

export const tooManyProducts = () =>
  new DomainRuleError('product_limit', `A store can list up to ${MAX_PRODUCTS} products.`);

export const storeNotLive = () =>
  new DomainRuleError('store_not_live', 'Publish your store before you send products for review.');

export const outOfStock = (name: string) =>
  new ConflictError(
    'out_of_stock',
    `${name} doesn't have enough in stock any more. Change the quantity and try again.`,
  );
