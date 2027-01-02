import type { ArtisanDocument, DocumentKind } from './documents.js';
import type { KycCheck } from './kyc.js';
import type { ArtisanProfile, PortfolioPhoto } from './profile.js';
import type { VerificationInfo } from './verification.js';

export type ProfileChanges = Partial<Omit<ArtisanProfile, 'userId' | 'createdAt'>>;

export interface ArtisanProfileRepository {
  ensure(userId: string): Promise<ArtisanProfile>;
  find(userId: string): Promise<ArtisanProfile | null>;
  update(userId: string, changes: ProfileChanges): Promise<ArtisanProfile>;
  lock(userId: string): Promise<void>;
  listPortfolio(userId: string): Promise<PortfolioPhoto[]>;
  addPortfolioPhoto(userId: string, photo: { key: string; caption: string | null }): Promise<PortfolioPhoto>;
  removePortfolioPhoto(userId: string, photoId: string): Promise<PortfolioPhoto | null>;
  listByStatus(status: ArtisanProfile['status'], limit: number): Promise<ApplicationQueueItem[]>;
  listIdsWithStatus(statuses: ArtisanProfile['status'][]): Promise<string[]>;
}

export interface VerificationRepository {
  get(userId: string): Promise<VerificationInfo>;
  save(userId: string, info: VerificationInfo): Promise<VerificationInfo>;
}

export interface KycRepository {
  // Keeps a fingerprint of the NIN, never the NIN itself.
  create(
    check: Omit<KycCheck, 'smileJobId' | 'completedAt' | 'reason' | 'message'>,
    nin: string,
  ): Promise<KycCheck>;
  attachJob(checkId: string, smileJobId: string): Promise<void>;
  // NIN fingerprints (as hex) from checks sent since the given time, or from all checks.
  ninKeys(since: Date | null): Promise<string[]>;
  // Who ran a check with each of these fingerprints.
  ninHolders(keys: string[]): Promise<{ key: string; userId: string }[]>;
  latest(userId: string): Promise<KycCheck | null>;
  findById(checkId: string): Promise<KycCheck | null>;
  findByJobId(smileJobId: string): Promise<KycCheck | null>;
  complete(
    checkId: string,
    result: { status: KycCheck['status']; reason: string | null; message: string | null; completedAt: Date },
  ): Promise<boolean>;
}

export interface DocumentRepository {
  list(userId: string): Promise<ArtisanDocument[]>;
  add(document: Omit<ArtisanDocument, 'id' | 'createdAt'>): Promise<ArtisanDocument>;
  remove(userId: string, documentId: string): Promise<ArtisanDocument | null>;
  removeKind(userId: string, kind: DocumentKind): Promise<ArtisanDocument[]>;
}

export interface StoredReview {
  id: string;
  userId: string;
  reviewerId: string;
  decision: 'approved' | 'rejected';
  reason: string | null;
  record: unknown;
  signature: Uint8Array;
  signatureKeyId: string;
  signatureAlgorithm: string;
  createdAt: Date;
}

export interface ReviewRepository {
  add(review: Omit<StoredReview, 'id'>): Promise<StoredReview>;
  list(userId: string): Promise<StoredReview[]>;
}

export interface ApplicationQueueItem {
  userId: string;
  status: ArtisanProfile['status'];
  categoryId: string | null;
  submittedAt: Date | null;
}
