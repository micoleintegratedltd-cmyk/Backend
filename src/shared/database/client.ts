import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';

export { PrismaClient };
export { Prisma } from '../../generated/prisma/client.js';

// Creates a Prisma client that talks to Postgres through the node-postgres driver.
export function createPrismaClient(databaseUrl: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return new PrismaClient({ adapter });
}
