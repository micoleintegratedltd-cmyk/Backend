import type { Database } from '../../../shared/database/index.js';
import { DomainRuleError, type Clock } from '../../../shared/kernel/index.js';
import type { PrismaFeaturedRepository } from '../infrastructure/prisma-featured-repository.js';
import type { SearchService } from './search-service.js';

export const MAX_FEATURED = 12;

// Providers admin picks for the landing page. Only listed providers show; anyone who drops out of search
// (suspended, unpublished) quietly disappears from the list too.
export class FeaturedService {
  constructor(
    private readonly db: Database,
    private readonly featured: PrismaFeaturedRepository,
    private readonly search: SearchService,
    private readonly clock: Clock,
  ) {}

  async cards() {
    return this.search.cards(await this.featured.list(), null);
  }

  async replace(adminId: string, providerIds: string[]) {
    const unique = [...new Set(providerIds)];
    const cards = await this.search.cards(unique, null);
    const listed = new Set(cards.map((card) => card.id));
    const missing = unique.filter((id) => !listed.has(id));
    if (missing.length > 0) {
      throw new DomainRuleError('provider_not_listed', 'Only providers who show in search can be featured.', [
        { path: 'providerIds', message: `Not in search: ${missing.join(', ')}` },
      ]);
    }
    await this.db.transaction(() => this.featured.replace(unique, adminId, this.clock.now()));
    return this.cards();
  }
}
