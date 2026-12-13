import { loadEnv, toAppConfig } from '../src/config/index.js';
import { seedReferenceData } from '../src/reference-data.js';
import { createPrismaClient } from '../src/shared/database/index.js';

// Fills in the reference data the app needs. You can run it as often as you like.
const config = toAppConfig(loadEnv());
const prisma = createPrismaClient(config.databaseUrl);
const { documents, categories } = await seedReferenceData(prisma);
console.log(`Seeded ${documents} legal documents and ${categories} catalog categories.`);
await prisma.$disconnect();
