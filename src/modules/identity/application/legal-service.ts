import { AUDIT_SIGNATURE_ALGORITHM, type AuditSigner } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { RequestMeta } from '../../../shared/http/request-meta.js';
import { DomainRuleError, newId, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type {
  LegalDocument,
  LegalDocumentKind,
  LegalDocumentText,
  LegalRepository,
  UserRepository,
} from '../domain/repositories.js';

export interface LegalDocumentStatus extends Omit<LegalDocument, 'id'> {
  id: string;
  opened: boolean;
  accepted: boolean;
}

export interface LegalStatus {
  documents: LegalDocumentStatus[];
  allRequiredAccepted: boolean;
  marketingOptIn: boolean;
}

// Terms and policies: records which documents the user opened, and signs every acceptance with ML-DSA-65.
export class LegalService {
  constructor(
    private readonly deps: {
      db: Database;
      legal: LegalRepository;
      users: UserRepository;
      signer: AuditSigner;
      clock: Clock;
    },
  ) {}

  async status(userId: string): Promise<LegalStatus> {
    const [documents, viewed, accepted, user] = await Promise.all([
      this.deps.legal.currentDocuments(),
      this.deps.legal.viewedDocumentIds(userId),
      this.deps.legal.acceptedDocumentIds(userId),
      this.deps.users.findById(userId),
    ]);
    const list = documents.map((doc) => ({
      ...doc,
      opened: viewed.has(doc.id),
      accepted: accepted.has(doc.id),
    }));
    return {
      documents: list,
      allRequiredAccepted: list.filter((doc) => doc.required).every((doc) => doc.accepted),
      marketingOptIn: user?.marketingOptIn ?? false,
    };
  }

  publicDocuments(): Promise<LegalDocument[]> {
    return this.deps.legal.currentDocuments();
  }

  async document(documentId: string): Promise<LegalDocumentText> {
    const document = await this.deps.legal.findText(documentId);
    if (!document) throw new NotFoundError('Document');
    return document;
  }

  // Admin publishes new text as the next version. Everyone has to accept a new version of a required document.
  async publish(input: {
    kind: LegalDocumentKind;
    title: string;
    summary: string;
    body: string;
    required: boolean;
  }): Promise<LegalDocumentText> {
    return this.deps.db.transaction(async () => {
      const latest = await this.deps.legal.latestOf(input.kind);
      return this.deps.legal.publish({
        id: newId(),
        ...input,
        version: (latest?.version ?? 0) + 1,
        url: latest?.url ?? `https://askmico.com/legal/${input.kind.replaceAll('_', '-')}`,
        publishedAt: this.deps.clock.now(),
      });
    });
  }

  async recordOpened(userId: string, documentId: string): Promise<void> {
    const documents = await this.deps.legal.currentDocuments();
    if (!documents.some((doc) => doc.id === documentId)) throw new NotFoundError('Document');
    await this.deps.legal.recordView(userId, documentId, this.deps.clock.now());
  }

  async accept(
    userId: string,
    input: { documentIds: string[]; marketingOptIn?: boolean | undefined },
    meta: RequestMeta,
  ): Promise<LegalStatus> {
    const [documents, viewed, accepted] = await Promise.all([
      this.deps.legal.currentDocuments(),
      this.deps.legal.viewedDocumentIds(userId),
      this.deps.legal.acceptedDocumentIds(userId),
    ]);
    const byId = new Map(documents.map((doc) => [doc.id, doc]));
    for (const id of input.documentIds) {
      if (!byId.has(id)) throw new NotFoundError('Document');
      if (!viewed.has(id)) {
        throw new DomainRuleError('document_not_opened', 'Open each document before you accept it.', [
          { path: 'documentIds', message: `${byId.get(id)!.title} has not been opened.` },
        ]);
      }
    }

    const now = this.deps.clock.now();
    await this.deps.db.transaction(async () => {
      for (const id of input.documentIds.filter((docId) => !accepted.has(docId))) {
        const doc = byId.get(id)!;
        const record = {
          type: 'legal_acceptance',
          userId,
          documentId: doc.id,
          kind: doc.kind,
          version: doc.version,
          acceptedAt: now.toISOString(),
          ip: meta.ip,
          userAgent: meta.userAgent,
        };
        const signed = this.deps.signer.sign(record);
        await this.deps.legal.createAcceptance({
          id: newId(),
          userId,
          documentId: doc.id,
          acceptedAt: now,
          ip: meta.ip,
          userAgent: meta.userAgent,
          record,
          signature: signed.signature,
          signatureKeyId: signed.keyId,
          signatureAlgorithm: AUDIT_SIGNATURE_ALGORITHM,
        });
      }
      if (input.marketingOptIn !== undefined) {
        const user = await this.deps.users.findById(userId);
        if (user) {
          user.setMarketingOptIn(input.marketingOptIn);
          await this.deps.users.save(user);
        }
      }
    });
    return this.status(userId);
  }

  // Checks a saved acceptance still matches its ML-DSA-65 signature.
  async verifyAcceptance(userId: string, documentId: string): Promise<boolean> {
    const stored = await this.deps.legal.findAcceptance(userId, documentId);
    return stored ? this.deps.signer.verify(stored.record, stored.signature, stored.signatureKeyId) : false;
  }

  async hasAcceptedRequired(userId: string): Promise<boolean> {
    return (await this.status(userId)).allRequiredAccepted;
  }
}
