import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { CustomerRepository } from '../domain/repositories.js';
import { PrismaCustomerRepository } from '../infrastructure/prisma-customer-repository.js';
import { AccountService } from './account-service.js';
import { AddressService } from './address-service.js';
import { NotificationService } from './notification-service.js';
import { ProfileService } from './profile-service.js';

export interface CustomersDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  uploads: Uploads;
  identity: IdentityApi;
  catalog: CatalogApi;
}

export interface CustomersServices {
  repo: CustomerRepository;
  profiles: ProfileService;
  addresses: AddressService;
  notifications: NotificationService;
  account: AccountService;
}

export function createCustomersServices(deps: CustomersDependencies): CustomersServices {
  const { db, crypto, clock, uploads, identity, catalog } = deps;
  const repo = new PrismaCustomerRepository(db, crypto.cipher);
  const profiles = new ProfileService({ repo, identity, catalog, uploads, clock });
  return {
    repo,
    profiles,
    addresses: new AddressService(db, repo),
    notifications: new NotificationService(repo, clock),
    account: new AccountService({ repo, identity, profiles, clock }),
  };
}
