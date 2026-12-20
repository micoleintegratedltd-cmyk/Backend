import type { PrismaClient } from './generated/prisma/client.js';
import { seedCatalog, seedShopCategories } from './modules/catalog/index.js';
import { newId } from './shared/kernel/index.js';

const LEGAL_DOCUMENTS = [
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

// Adds the legal documents, service categories and shop categories the app needs. Existing rows are left alone, so it is safe
// to run on every start.
export async function seedReferenceData(
  prisma: PrismaClient,
): Promise<{ documents: number; categories: number; shopCategories: number }> {
  for (const doc of LEGAL_DOCUMENTS) {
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
  return {
    documents: LEGAL_DOCUMENTS.length,
    categories: await seedCatalog(prisma),
    shopCategories: await seedShopCategories(prisma),
  };
}
