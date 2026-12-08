import { loadEnv, toAppConfig } from '../src/config/index.js';
import { seedCatalog } from '../src/modules/catalog/index.js';
import { createPrismaClient } from '../src/shared/database/index.js';
import { newId } from '../src/shared/kernel/index.js';

// Fills in the reference data the app needs. You can run it as often as you like.
const config = toAppConfig(loadEnv());
const prisma = createPrismaClient(config.databaseUrl);

const legalDocuments = [
  {
    kind: 'terms_of_service',
    title: 'Terms of service',
    summary: 'How bookings, quotes and cancellations work',
    required: true,
  },
  {
    kind: 'privacy_policy',
    title: 'Privacy policy',
    summary: 'What we collect, why, and how to control it',
    required: true,
  },
  {
    kind: 'escrow_payments',
    title: 'Escrow & payments policy',
    summary: 'When funds are held, released or refunded',
    required: true,
  },
  {
    kind: 'community_guidelines',
    title: 'Community & dispute guidelines',
    summary: 'Respectful conduct and how disputes are handled',
    required: false,
  },
] as const;

for (const doc of legalDocuments) {
  await prisma.legalDocument.upsert({
    where: { kind_version: { kind: doc.kind, version: 1 } },
    create: {
      id: newId(),
      version: 1,
      url: `https://askmico.com/legal/${doc.kind.replaceAll('_', '-')}`,
      ...doc,
    },
    update: {},
  });
}

console.log(`Seeded ${legalDocuments.length} legal documents.`);
console.log(`Seeded ${await seedCatalog(prisma)} catalog categories.`);
await prisma.$disconnect();
