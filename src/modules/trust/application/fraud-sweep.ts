import { addDays, type Clock } from '../../../shared/kernel/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { VerificationApi } from '../../verification/index.js';
import type { TrustCaseRepository } from '../domain/repositories.js';
import { REPORT_WINDOW_DAYS, type FraudSignal } from '../domain/trust-case.js';

export interface FraudSignalApis {
  payments: Pick<PaymentsApi, 'sharedBankAccounts'>;
  identity: Pick<IdentityApi, 'sharedDevices'>;
  artisans: Pick<ArtisansApi, 'idNumberKeys' | 'idNumberHolders'>;
  verification: VerificationApi;
}

interface Group {
  signal: FraudSignal;
  key: string;
  userIds: string[];
}

const DEVICE_WINDOW_DAYS = 30;
const MANY_REPORTERS = 3;

// Raises fraud alerts for accounts that share a bank account, an ID number or a device, and for accounts
// many people reported this week. An open alert takes in new accounts; a closed one comes back only when a
// new account joins it, or, for reports, when enough new people report the account.
export class FraudSweep {
  // When the last run started. ID numbers and devices are checked again only if they changed since then,
  // with a day's overlap; the first run after the server starts checks everything.
  private checkedAt: Date | null = null;

  constructor(private readonly deps: FraudSignalApis & { cases: TrustCaseRepository; clock: Clock }) {}

  async run(): Promise<void> {
    const now = this.deps.clock.now();
    const since = this.checkedAt ? addDays(this.checkedAt, -1) : null;
    const groups = [
      ...(await this.bankAccounts()),
      ...(await this.idNumbers(since)),
      ...(await this.devices(now, since)),
    ];
    for (const group of groups) await this.raise(group, now);
    await this.manyReports(now);
    this.checkedAt = now;
  }

  private async bankAccounts(): Promise<Group[]> {
    const shared = await this.deps.payments.sharedBankAccounts();
    return shared.map((group) => ({ signal: 'same_bank_account', ...group }));
  }

  // Artisans' NINs and the ID numbers businesses and vendors give share one fingerprint, so a match across
  // the two counts too.
  private async idNumbers(since: Date | null): Promise<Group[]> {
    const { artisans, verification } = this.deps;
    const keys = [
      ...new Set([...(await artisans.idNumberKeys(since)), ...(await verification.idNumberKeys(since))]),
    ];
    const holders = [
      ...(await artisans.idNumberHolders(keys)),
      ...(await verification.idNumberHolders(keys)),
    ];
    const byKey = new Map<string, Set<string>>();
    for (const { key, userId } of holders) byKey.set(key, (byKey.get(key) ?? new Set()).add(userId));
    return [...byKey]
      .filter(([, userIds]) => userIds.size > 1)
      .map(([key, userIds]) => ({ signal: 'same_id_number', key, userIds: [...userIds] }));
  }

  private async devices(now: Date, since: Date | null): Promise<Group[]> {
    const window = addDays(now, -DEVICE_WINDOW_DAYS);
    const shared = await this.deps.identity.sharedDevices(since ?? window, window);
    return shared.map((group) => ({ signal: 'same_device', ...group }));
  }

  private async raise(group: Group, now: Date): Promise<void> {
    const { cases } = this.deps;
    const accounts = [...new Set(group.userIds)].sort();
    const open = await cases.openAlert(group.signal, group.key);
    if (open) {
      const joined = accounts.filter((id) => !open.accountIds.includes(id));
      if (joined.length > 0) {
        await cases.update(open.id, { accountIds: [...open.accountIds, ...joined], updatedAt: now });
      }
      return;
    }
    const last = await cases.lastClosedAlert(group.signal, group.key);
    if (last && accounts.every((id) => last.accountIds.includes(id))) return;
    await cases.createAlert({ signal: group.signal, signalKey: group.key, accountIds: accounts, at: now });
  }

  private async manyReports(now: Date): Promise<void> {
    const { cases } = this.deps;
    const weekAgo = addDays(now, -REPORT_WINDOW_DAYS);
    for (const accountId of await cases.reportedAccounts(weekAgo, MANY_REPORTERS)) {
      if (await cases.openAlert('many_reports', accountId)) continue;
      const last = await cases.lastClosedAlert('many_reports', accountId);
      if (last?.closedAt && last.closedAt > weekAgo) {
        if ((await cases.reportersAfter(accountId, last.closedAt)) < MANY_REPORTERS) continue;
      }
      await cases.createAlert({
        signal: 'many_reports',
        signalKey: accountId,
        accountIds: [accountId],
        at: now,
      });
    }
  }
}
