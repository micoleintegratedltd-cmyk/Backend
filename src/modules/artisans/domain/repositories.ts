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
}

export interface VerificationRepository {
  get(userId: string): Promise<VerificationInfo>;
  save(userId: string, info: VerificationInfo): Promise<VerificationInfo>;
}

export interface KycRepository {
  create(check: Omit<KycCheck, 'smileJobId' | 'completedAt' | 'reason' | 'message'>): Promise<KycCheck>;
  attachJob(checkId: string, smileJobId: string): Promise<void>;
  latest(userId: string): Promise<KycCheck | null>;
  findById(checkId: string): Promise<KycCheck | null>;
  findByJobId(smileJobId: string): Promise<KycCheck | null>;
  complete(
    checkId: string,
    result: { status: KycCheck['status']; reason: string | null; message: string | null; completedAt: Date },
  ): Promise<boolean>;
}
