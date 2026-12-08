import type { Database } from '../../../shared/database/index.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import {
  isSingleSlot,
  MAX_CERTIFICATES,
  type ArtisanDocument,
  type DocumentKind,
} from '../domain/documents.js';
import { tooManyCertificates } from '../domain/errors.js';
import type { ArtisanProfileRepository, DocumentRepository } from '../domain/repositories.js';
import { assertEditable } from './verification-service.js';

export const DOCUMENT_UPLOAD: UploadKind = {
  prefix: 'artisans/documents',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'application/pdf'],
};

// Handles ID documents and certificates. Files go straight from the app to private storage.
export class DocumentService {
  constructor(
    private readonly db: Database,
    private readonly profiles: ArtisanProfileRepository,
    private readonly documents: DocumentRepository,
    private readonly uploads: Uploads,
  ) {}

  list(userId: string): Promise<ArtisanDocument[]> {
    return this.documents.list(userId);
  }

  async beginUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    await assertEditable(this.profiles, userId);
    return this.uploads.begin(DOCUMENT_UPLOAD, userId, file);
  }

  async attach(
    userId: string,
    kind: DocumentKind,
    key: string,
    fileName: string | null,
  ): Promise<ArtisanDocument> {
    const upload = await this.uploads.confirm(DOCUMENT_UPLOAD, userId, key);
    const { document, replaced } = await this.db.transaction(async () => {
      await assertEditable(this.profiles, userId);
      await this.profiles.lock(userId);
      let replaced: ArtisanDocument[] = [];
      if (isSingleSlot(kind)) {
        replaced = await this.documents.removeKind(userId, kind);
      } else {
        const certificates = (await this.documents.list(userId)).filter((doc) => doc.kind === 'certificate');
        if (certificates.length >= MAX_CERTIFICATES) throw tooManyCertificates();
      }
      const document = await this.documents.add({
        userId,
        kind,
        key: upload.key,
        contentType: upload.contentType,
        size: upload.size,
        fileName,
      });
      return { document, replaced };
    });
    for (const old of replaced) await this.uploads.discard(old.key);
    return document;
  }

  async remove(userId: string, documentId: string): Promise<void> {
    await assertEditable(this.profiles, userId);
    const removed = await this.documents.remove(userId, documentId);
    if (!removed) throw new NotFoundError('Document');
    await this.uploads.discard(removed.key);
  }

  downloadUrl(document: ArtisanDocument): Promise<string> {
    return this.uploads.downloadUrl(document.key);
  }
}
