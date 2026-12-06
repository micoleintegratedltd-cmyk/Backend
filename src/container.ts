import type { Router } from 'express';
import type { AppConfig } from './config/index.js';
import {
  createCryptoServices,
  type CryptoServices,
  type PasswordHasherOptions,
} from './shared/crypto/index.js';
import { createPrismaClient, Database } from './shared/database/index.js';
import { createLogger, type Logger } from './shared/http/logger.js';
import { systemClock, type Clock } from './shared/kernel/clock.js';

export interface RouteMount {
  path: string;
  router: Router;
}

export interface Container {
  config: AppConfig;
  logger: Logger;
  db: Database;
  clock: Clock;
  crypto: CryptoServices;
  routes: RouteMount[];
  shutdown(): Promise<void>;
}

export interface ContainerOverrides {
  logger?: Logger;
  clock?: Clock;
  passwordOptions?: PasswordHasherOptions;
}

/** Composition root: creates infrastructure, wires modules and returns everything the app needs. */
export async function buildContainer(
  config: AppConfig,
  overrides: ContainerOverrides = {},
): Promise<Container> {
  const logger = overrides.logger ?? createLogger(config.logLevel, config.env === 'development');
  const db = new Database(createPrismaClient(config.databaseUrl));
  const clock = overrides.clock ?? systemClock;
  const crypto = await createCryptoServices(config.crypto, db, overrides.passwordOptions);

  return {
    config,
    logger,
    db,
    clock,
    crypto,
    routes: [],
    shutdown: () => db.disconnect(),
  };
}
