import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import type { ProductRepository } from '../domain/repositories.js';
import { PrismaProductRepository } from '../infrastructure/prisma-product-repository.js';
import { ProductService } from './product-service.js';
import { ProductReviewService } from './review-service.js';
import { StockService } from './stock-service.js';

export interface ProductsDependencies {
  db: Database;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  decisions: DecisionLog;
  vendors: VendorsApi;
}

export interface ProductsServices {
  vendors: VendorsApi;
  repo: ProductRepository;
  products: ProductService;
  reviews: ProductReviewService;
  stock: StockService;
}

export function createProductsServices(deps: ProductsDependencies): ProductsServices {
  const { db, clock, events, uploads, decisions, vendors } = deps;
  const repo = new PrismaProductRepository(db);
  return {
    vendors,
    repo,
    products: new ProductService({ db, products: repo, vendors, uploads, events, clock }),
    reviews: new ProductReviewService({ db, products: repo, decisions, events, clock }),
    stock: new StockService({ db, products: repo, events }),
  };
}
