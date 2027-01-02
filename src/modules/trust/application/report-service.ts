import type { Database } from '../../../shared/database/index.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import { cannotReportOwn } from '../domain/errors.js';
import type { TrustCaseRepository } from '../domain/repositories.js';
import type { ReportReason, TargetType, TrustReport } from '../domain/trust-case.js';
import type { ReportTargets } from './targets.js';

export interface ReportInput {
  targetType: TargetType;
  targetId: string;
  reason: ReportReason;
  note: string | null;
}

const TARGET_LABELS: Record<TargetType, string> = {
  message: 'Message',
  review: 'Review',
  product_review: 'Review',
  store_review: 'Review',
  provider: 'Provider',
  business_service: 'Service',
  product: 'Product',
  account: 'Account',
};

export interface ReportServiceDeps {
  db: Database;
  cases: TrustCaseRepository;
  targets: ReportTargets;
  rateLimiter: RateLimiter;
  clock: Clock;
}

// Anyone signed in can report a message, review, listing or account. Reports about the same thing go into
// one case for the trust and safety team.
export class ReportService {
  constructor(private readonly deps: ReportServiceDeps) {}

  async report(reporterId: string, input: ReportInput): Promise<TrustReport> {
    const { db, cases, targets, rateLimiter, clock } = this.deps;
    await rateLimiter.consume(
      `trust-report:${reporterId}`,
      { points: 20, windowSeconds: 3600 },
      'You have sent a lot of reports. Try again in an hour.',
    );
    const ownerId = await targets.ownerForReporter(reporterId, input.targetType, input.targetId);
    if (!ownerId) throw new NotFoundError(TARGET_LABELS[input.targetType]);
    if (ownerId === reporterId) throw cannotReportOwn();
    return db.transaction(async () => {
      const now = clock.now();
      const trustCase = await cases.openForTarget({
        kind: 'report',
        targetType: input.targetType,
        targetId: input.targetId,
        ownerId,
        signal: null,
        signalKey: null,
        accountIds: [],
        createdAt: now,
        updatedAt: now,
      });
      await cases.lock(trustCase.id);
      const report = await cases.addReport({
        caseId: trustCase.id,
        reporterId,
        reason: input.reason,
        note: input.note,
        createdAt: now,
      });
      await cases.update(trustCase.id, { updatedAt: now });
      return report;
    });
  }
}
