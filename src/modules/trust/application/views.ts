import type { AdminDecision } from '../../../shared/audit/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  accountsOf,
  caseReference,
  caseTypeOf,
  riskOf,
  type FraudSignal,
  type TrustCase,
  type TrustReport,
} from '../domain/trust-case.js';
import type { Related } from './related-records.js';
import type { ReportTargets, TargetView } from './targets.js';

const SIGNAL_TITLES: Record<FraudSignal, { title: string; detail: string }> = {
  same_bank_account: {
    title: 'Accounts share a bank account',
    detail: 'The same payout account number is saved on each account.',
  },
  same_id_number: {
    title: 'Accounts share an ID number',
    detail: 'The same ID number was given for verification on each account.',
  },
  same_device: {
    title: 'Accounts signed in from one device',
    detail: 'Each account signed in from the same phone or computer.',
  },
  many_reports: {
    title: 'Many reports about one account',
    detail: 'Three or more reports about this account in 7 days.',
  },
};

type Names = (userIds: string[]) => Promise<Map<string, string>>;

export const namesFrom =
  (identity: Pick<IdentityApi, 'getUser'>): Names =>
  async (userIds) => {
    const unique = [...new Set(userIds)];
    const users = await Promise.all(unique.map((userId) => identity.getUser(userId)));
    return new Map(unique.map((userId, index) => [userId, users[index]?.fullName ?? 'Deleted account']));
  };

const titleOf = (trustCase: TrustCase, target: TargetView | null) =>
  trustCase.signal ? SIGNAL_TITLES[trustCase.signal].title : (target?.title ?? 'Removed item');

export async function toCaseRows(
  targets: ReportTargets,
  names: Names,
  list: { trustCase: TrustCase; reports: { total: number; recent: number } }[],
) {
  const described = await Promise.all(
    list.map(({ trustCase }) =>
      trustCase.targetType && trustCase.targetId
        ? targets.describe(trustCase.targetType, trustCase.targetId)
        : Promise.resolve(null),
    ),
  );
  const owners = await names(list.flatMap(({ trustCase }) => accountsOf(trustCase)));
  return list.map(({ trustCase, reports }, index) => ({
    id: trustCase.id,
    reference: caseReference(trustCase),
    kind: trustCase.kind,
    type: caseTypeOf(trustCase),
    targetType: trustCase.targetType,
    targetId: trustCase.targetId,
    signal: trustCase.signal,
    title: titleOf(trustCase, described[index]!),
    accounts: accountsOf(trustCase).map((userId) => ({ id: userId, name: owners.get(userId)! })),
    reports: reports.total,
    reportsThisWeek: reports.recent,
    risk: riskOf(trustCase.kind, reports.recent),
    status: trustCase.status,
    outcome: trustCase.outcome,
    escalatedAt: trustCase.escalatedAt,
    closedAt: trustCase.closedAt,
    createdAt: trustCase.createdAt,
    updatedAt: trustCase.updatedAt,
  }));
}

export async function toCaseDetails(
  identity: Pick<IdentityApi, 'getUser'>,
  details: {
    trustCase: TrustCase;
    reports: TrustReport[];
    target: TargetView | null;
    history: AdminDecision[];
    reportCounts: { total: number; recent: number };
    related: Map<string, Related>;
  },
) {
  const { trustCase, reports, target, history, reportCounts, related } = details;
  const names = namesFrom(identity);
  const people = await names([
    ...reports.map((report) => report.reporterId),
    ...history.map((decision) => decision.adminId),
  ]);
  const accounts = await Promise.all(
    accountsOf(trustCase).map(async (userId) => {
      const user = await identity.getUser(userId);
      return {
        id: userId,
        name: user?.fullName ?? 'Deleted account',
        roles: user?.roles ?? [],
        status: user?.status ?? 'deleted',
        restricted: user?.restriction !== null && user?.restriction !== undefined,
        createdAt: user?.createdAt ?? null,
        // Bookings, open disputes and payouts in the last 30 days.
        related: related.get(userId)!,
      };
    }),
  );
  return {
    id: trustCase.id,
    reference: caseReference(trustCase),
    kind: trustCase.kind,
    type: caseTypeOf(trustCase),
    title: titleOf(trustCase, target),
    signal: trustCase.signal ? { code: trustCase.signal, ...SIGNAL_TITLES[trustCase.signal] } : null,
    // The reported message, review, listing or account. Null for fraud alerts.
    target: target
      ? {
          type: target.type,
          id: target.id,
          title: target.title,
          text: target.text,
          // Already removed, hidden or taken down.
          gone: target.gone,
          ...target.context,
        }
      : null,
    accounts,
    reports: reports.map((report) => ({
      id: report.id,
      reason: report.reason,
      note: report.note,
      reporter: { id: report.reporterId, name: people.get(report.reporterId)! },
      createdAt: report.createdAt,
    })),
    reportsThisWeek: reportCounts.recent,
    risk: riskOf(trustCase.kind, reportCounts.recent),
    status: trustCase.status,
    outcome: trustCase.outcome,
    // What the team did, with each finding, oldest first.
    history: history
      .map((decision) => ({
        action: decision.action.replace('trust.', ''),
        finding: decision.details['finding'] ?? null,
        admin: { id: decision.adminId, name: people.get(decision.adminId)! },
        at: decision.createdAt,
        intact: decision.intact,
      }))
      .reverse(),
    escalatedAt: trustCase.escalatedAt,
    closedAt: trustCase.closedAt,
    createdAt: trustCase.createdAt,
    updatedAt: trustCase.updatedAt,
  };
}
