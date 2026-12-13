import type { Clock, Kobo } from '../../../shared/kernel/index.js';
import { toPostingLines, type AccountRef, type JournalDraft } from '../domain/ledger.js';
import type { LedgerRepository } from '../domain/repositories.js';

// The escrow ledger. Every money movement goes through here, so the books always balance.
export class Ledger {
  constructor(
    private readonly repo: LedgerRepository,
    private readonly clock: Clock,
  ) {}

  // Records the movements once. Returns false if this reference was already recorded.
  async post(draft: JournalDraft): Promise<boolean> {
    const lines = toPostingLines(draft);
    if (lines.length === 0) return false;
    return this.repo.post(draft, lines, this.clock.now());
  }

  balance(account: AccountRef): Promise<Kobo> {
    return this.repo.balance(account);
  }

  balances(list: AccountRef[]): Promise<Kobo[]> {
    return this.repo.balances(list);
  }

  get repository(): LedgerRepository {
    return this.repo;
  }
}
