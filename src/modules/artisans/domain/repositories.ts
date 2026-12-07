import type { ArtisanProfile, PortfolioPhoto } from './profile.js';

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
