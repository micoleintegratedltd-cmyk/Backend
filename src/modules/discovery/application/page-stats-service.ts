import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import { lagosDate } from '../domain/listing.js';
import type { PageStatRepository } from '../domain/repositories.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// How often a provider's page is opened and how often they show up in search, for their dashboard.
export class PageStatsService {
  constructor(
    private readonly stats: PageStatRepository,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  // Counting is never worth failing a customer's request over, so errors are only logged.
  async recordView(providerId: string): Promise<void> {
    try {
      await this.stats.addView(providerId, lagosDate(this.clock.now()));
    } catch (error) {
      this.logger.error({ err: error, providerId }, 'could not count a page view');
    }
  }

  async recordAppearances(providerIds: string[]): Promise<void> {
    try {
      await this.stats.addAppearances([...new Set(providerIds)], lagosDate(this.clock.now()));
    } catch (error) {
      this.logger.error({ err: error }, 'could not count search appearances');
    }
  }

  // Totals for the last few days, today included.
  async lastDays(providerId: string, days: number) {
    const now = this.clock.now();
    const from = lagosDate(new Date(now.getTime() - (days - 1) * DAY_MS));
    const to = lagosDate(now);
    return { from, to, ...(await this.stats.totals(providerId, from, to)) };
  }
}
