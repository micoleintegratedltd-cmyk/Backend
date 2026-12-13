import type { Kobo } from '../../../shared/kernel/index.js';
import { invalidMovement } from './errors.js';

export const ACCOUNT_KINDS = [
  'escrow',
  'provider_payable',
  'customer_refund',
  'platform_revenue',
  'collections',
  'disbursements',
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

// The owner id used for AskMico's own accounts, which don't belong to a job or a user.
export const SYSTEM_OWNER = '00000000-0000-0000-0000-000000000000';

export interface AccountRef {
  kind: AccountKind;
  ownerId: string;
}

export const accounts = {
  escrow: (jobId: string): AccountRef => ({ kind: 'escrow', ownerId: jobId }),
  providerPayable: (userId: string): AccountRef => ({ kind: 'provider_payable', ownerId: userId }),
  customerRefund: (userId: string): AccountRef => ({ kind: 'customer_refund', ownerId: userId }),
  platformRevenue: (): AccountRef => ({ kind: 'platform_revenue', ownerId: SYSTEM_OWNER }),
  collections: (): AccountRef => ({ kind: 'collections', ownerId: SYSTEM_OWNER }),
  disbursements: (): AccountRef => ({ kind: 'disbursements', ownerId: SYSTEM_OWNER }),
};

// Accounts that hold someone's real money, so they can never go below zero. The outside-world accounts
// mirror money that came in or went out, so they only ever grow in one direction.
export const isGuarded = (kind: AccountKind): boolean =>
  kind === 'escrow' || kind === 'provider_payable' || kind === 'customer_refund';

export const JOURNAL_KINDS = ['collection', 'release', 'refund', 'payout', 'card_refund'] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

export interface Movement {
  from: AccountRef;
  to: AccountRef;
  amount: Kobo;
}

export interface JournalDraft {
  kind: JournalKind;
  // Recording the same reference twice does nothing, so retries are safe.
  reference: string;
  jobId: string | null;
  memo: string | null;
  movements: Movement[];
}

export interface PostingLine {
  account: AccountRef;
  amount: Kobo;
}

const sameAccount = (a: AccountRef, b: AccountRef) => a.kind === b.kind && a.ownerId === b.ownerId;

// Turns money movements into ledger lines: each movement takes from one account and adds to another, so the
// lines always add up to zero. Zero-value movements are dropped.
export function toPostingLines(draft: JournalDraft): PostingLine[] {
  const lines: PostingLine[] = [];
  for (const movement of draft.movements) {
    if (!Number.isSafeInteger(movement.amount) || movement.amount < 0) throw invalidMovement(movement.amount);
    if (movement.amount === 0) continue;
    if (sameAccount(movement.from, movement.to)) throw invalidMovement(movement.amount);
    lines.push({ account: movement.from, amount: -movement.amount });
    lines.push({ account: movement.to, amount: movement.amount });
  }
  return lines;
}

// How much each guarded account loses in this journal, so the repository can check it has enough first.
export function outgoingByAccount(lines: PostingLine[]): Map<string, { account: AccountRef; amount: Kobo }> {
  const totals = new Map<string, { account: AccountRef; amount: Kobo }>();
  for (const line of lines) {
    if (!isGuarded(line.account.kind)) continue;
    const key = `${line.account.kind}:${line.account.ownerId}`;
    const current = totals.get(key) ?? { account: line.account, amount: 0 };
    current.amount -= line.amount;
    totals.set(key, current);
  }
  for (const [key, total] of totals) if (total.amount <= 0) totals.delete(key);
  return totals;
}
