import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { ArtisanDocument, DocumentKind } from '../domain/documents.js';
import type { DocumentRepository, ReviewRepository, StoredReview } from '../domain/repositories.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { toBytes } from '../../../shared/crypto/index.js';

export class PrismaDocumentRepository implements DocumentRepository {
  constructor(private readonly db: Database) {}

  list(userId: string): Promise<ArtisanDocument[]> {
    return this.db.client.artisanDocument.findMany({
      where: { userId },
      orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
    });
  }

  add(document: Omit<ArtisanDocument, 'id' | 'createdAt'>): Promise<ArtisanDocument> {
    return this.db.client.artisanDocument.create({ data: { id: newId(), ...document } });
  }

  async remove(userId: string, documentId: string): Promise<ArtisanDocument | null> {
    const row = await this.db.client.artisanDocument.findFirst({ where: { id: documentId, userId } });
    if (!row) return null;
    await this.db.client.artisanDocument.delete({ where: { id: row.id } });
    return row;
  }

  async removeKind(userId: string, kind: DocumentKind): Promise<ArtisanDocument[]> {
    const rows = await this.db.client.artisanDocument.findMany({ where: { userId, kind } });
    await this.db.client.artisanDocument.deleteMany({ where: { userId, kind } });
    return rows;
  }
}

export class PrismaReviewRepository implements ReviewRepository {
  constructor(private readonly db: Database) {}

  async add(review: Omit<StoredReview, 'id'>): Promise<StoredReview> {
    return this.db.client.applicationReview.create({
      data: {
        id: newId(),
        ...review,
        record: review.record as Prisma.InputJsonValue,
        signature: toBytes(review.signature),
      },
    });
  }

  list(userId: string): Promise<StoredReview[]> {
    return this.db.client.applicationReview.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }
}
