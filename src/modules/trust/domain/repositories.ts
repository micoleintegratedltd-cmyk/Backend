import type { PageCursor } from '../../../shared/kernel/index.js';
import type { CaseStatus, FraudSignal, TargetType, TrustCase, TrustReport } from './trust-case.js';

export type NewTrustCase = Omit<
  TrustCase,
  'id' | 'number' | 'status' | 'outcome' | 'escalatedAt' | 'closedAt'
>;

export interface CaseFilter {
  statuses: CaseStatus[];
  // Fraud alerts only, or reports about these kinds of thing.
  fraudAlerts?: boolean;
  targetTypes?: TargetType[];
  limit: number;
  before?: PageCursor;
}

export interface TrustCaseRepository {
  // The open case for a reported thing. Made if there isn't one; two reports at once still share it.
  openForTarget(input: NewTrustCase & { targetType: TargetType; targetId: string }): Promise<TrustCase>;
  find(id: string): Promise<TrustCase | null>;
  lock(id: string): Promise<void>;
  update(id: string, patch: Partial<Omit<TrustCase, 'id' | 'number' | 'createdAt'>>): Promise<TrustCase>;
  // Most recent activity first.
  list(filter: CaseFilter): Promise<TrustCase[]>;
  // Cases not yet closed, by kind and target type.
  activeCounts(): Promise<{ kind: TrustCase['kind']; targetType: TargetType | null; count: number }[]>;
  addReport(report: Omit<TrustReport, 'id'>): Promise<TrustReport>;
  reports(caseId: string): Promise<TrustReport[]>;
  // For each case: all its reports, and those made since the given time.
  reportCounts(caseIds: string[], since: Date): Promise<Map<string, { total: number; recent: number }>>;

  // The fraud alert for a signal and key that is still open, and the last one that was closed.
  openAlert(signal: FraudSignal, key: string): Promise<TrustCase | null>;
  lastClosedAlert(signal: FraudSignal, key: string): Promise<TrustCase | null>;
  // Null when another sweep raised the same alert at the same moment.
  createAlert(input: {
    signal: FraudSignal;
    signalKey: string;
    accountIds: string[];
    at: Date;
  }): Promise<TrustCase | null>;
  // Accounts whose messages, reviews, listings or profile were reported by at least this many people since
  // the given time, and how many people reported one account after a given time.
  reportedAccounts(since: Date, minReporters: number): Promise<string[]>;
  reportersAfter(accountId: string, after: Date): Promise<number>;
}
