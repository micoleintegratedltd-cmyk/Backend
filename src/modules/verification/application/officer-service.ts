import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import {
  NotFoundError,
  sameHours,
  visitSlots,
  type Clock,
  type TimeRange,
} from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import {
  OFFICER_ACTIVE,
  type CaseEvidence,
  type CaseStatus,
  type FieldCheck,
  type Finding,
  type VerificationCase,
} from '../domain/case.js';
import { checksOffList } from '../domain/checklist.js';
import {
  checksNotOnList,
  findingsIncomplete,
  tooMuchEvidence,
  visitNotConfirmed,
  wrongStatus,
} from '../domain/errors.js';
import type { CaseRepository } from '../domain/repositories.js';

export const EVIDENCE_UPLOAD: UploadKind = {
  prefix: 'verification/evidence',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'application/pdf'],
};

export const MAX_EVIDENCE = 20;

// How the officer's list is grouped on their screens.
export const OFFICER_GROUPS: Record<'assigned' | 'in_progress' | 'submitted' | 'history', CaseStatus[]> = {
  assigned: ['assigned', 'visit_planned'],
  in_progress: ['in_progress', 'paused', 'rework'],
  submitted: ['evidence_submitted'],
  history: ['approved', 'rejected', 'review_required', 'suspended'],
};

const WORKING: CaseStatus[] = ['in_progress', 'rework'];
// Officers visit on weekdays, 9am to 5pm.
const OFFICER_HOURS = sameHours(['mon', 'tue', 'wed', 'thu', 'fri'], '09:00', '17:00');

export interface OfficerServiceDeps {
  db: Database;
  cases: CaseRepository;
  uploads: Uploads;
  events: EventBus;
  clock: Clock;
}

// The field officer's work on the cases assigned to them. Officers never see another officer's cases.
export class OfficerService {
  constructor(private readonly deps: OfficerServiceDeps) {}

  list(
    officerId: string,
    group: keyof typeof OFFICER_GROUPS | 'all',
    limit = 100,
  ): Promise<VerificationCase[]> {
    const statuses = group === 'all' ? undefined : OFFICER_GROUPS[group];
    return this.deps.cases.list({ officerId, statuses, limit });
  }

  async dashboard(officerId: string) {
    const [counts, active] = await Promise.all([
      this.deps.cases.countByStatus(officerId),
      this.deps.cases.list({ officerId, statuses: OFFICER_ACTIVE, limit: 100 }),
    ]);
    const count = (statuses: CaseStatus[]) => statuses.reduce((sum, s) => sum + (counts.get(s) ?? 0), 0);
    const now = this.deps.clock.now();
    return {
      counts: {
        assigned: count(OFFICER_GROUPS.assigned),
        inProgress: count(OFFICER_GROUPS.in_progress),
        submitted: count(OFFICER_GROUPS.submitted),
        decided: count(OFFICER_GROUPS.history),
      },
      upcomingVisits: active
        .filter((c) => c.status === 'visit_planned' && c.visit.startsAt && c.visit.startsAt >= now)
        .sort((a, b) => a.visit.startsAt!.getTime() - b.visit.startsAt!.getTime()),
      needsAttention: active.filter((c) =>
        ['assigned', 'rework', 'in_progress', 'paused'].includes(c.status),
      ),
    };
  }

  // One of the officer's cases. Anyone else's is reported as not found.
  async get(officerId: string, caseId: string): Promise<VerificationCase> {
    const verification = await this.deps.cases.find(caseId);
    if (!verification || verification.officerId !== officerId) throw new NotFoundError('Case');
    return verification;
  }

  entries(verification: VerificationCase) {
    return this.deps.cases.listEntries(verification.id);
  }

  evidence(verification: VerificationCase): Promise<CaseEvidence[]> {
    return this.deps.cases.listEvidence(verification.id);
  }

  async ask(officerId: string, caseId: string, body: string): Promise<void> {
    await this.get(officerId, caseId);
    await this.deps.cases.addEntry(caseId, {
      authorId: officerId,
      kind: 'question',
      body,
      at: this.deps.clock.now(),
    });
  }

  // A safety worry, a visit that's no longer needed or unclear details: the case pauses until admin replies.
  async reportConcern(
    officerId: string,
    caseId: string,
    concern: {
      kind: 'safety' | 'not_needed' | 'unclear' | 'no_show' | 'wrong_place' | 'unsafe';
      body: string;
    },
  ): Promise<VerificationCase> {
    return this.move(
      officerId,
      caseId,
      [...OFFICER_ACTIVE.filter((s) => s !== 'paused')],
      'be paused',
      async (now) => {
        await this.deps.cases.addEntry(caseId, {
          authorId: officerId,
          kind: `concern_${concern.kind}`,
          body: concern.body,
          at: now,
        });
        return { status: 'paused' };
      },
    );
  }

  // Free two-hour visit times for this case over the next week, around the officer's other planned visits.
  async visitSlots(officerId: string, caseId: string): Promise<TimeRange[]> {
    const verification = await this.get(officerId, caseId);
    if (!['assigned', 'visit_planned'].includes(verification.status)) throw wrongStatus('plan a visit');
    const planned = await this.deps.cases.list({
      officerId,
      statuses: ['visit_planned', 'in_progress'],
      limit: 100,
    });
    const booked = planned
      .filter((other) => other.id !== caseId && other.visit.startsAt && other.visit.endsAt)
      .map((other) => ({ startsAt: other.visit.startsAt!, endsAt: other.visit.endsAt! }));
    return visitSlots(OFFICER_HOURS, booked, this.deps.clock.now());
  }

  // Suggests a visit window. The provider is told and confirms or asks for another time.
  async planVisit(
    officerId: string,
    caseId: string,
    visit: { startsAt: Date; endsAt: Date; message: string | null },
  ): Promise<VerificationCase> {
    const updated = await this.move(
      officerId,
      caseId,
      ['assigned', 'visit_planned'],
      'plan a visit',
      async (now) => {
        await this.deps.cases.addEntry(caseId, {
          authorId: officerId,
          kind: 'visit_planned',
          body: visit.message,
          at: now,
        });
        return {
          status: 'visit_planned',
          visit: { ...visit, status: 'proposed', reply: null, startedAt: null },
        };
      },
    );
    await this.announce(updated, 'visit_planned', visit.message);
    return updated;
  }

  // The officer has arrived. The provider must have confirmed the time first.
  async startVisit(
    officerId: string,
    caseId: string,
    arrival: { correctPlace: boolean; providerPresent: boolean },
  ): Promise<VerificationCase> {
    return this.move(officerId, caseId, ['visit_planned'], 'start a visit', async (now, current) => {
      if (current.visit.status !== 'confirmed') throw visitNotConfirmed();
      await this.deps.cases.addEntry(caseId, {
        authorId: officerId,
        kind: 'visit_started',
        body: `Correct place: ${arrival.correctPlace ? 'yes' : 'no'}. Provider present: ${arrival.providerPresent ? 'yes' : 'no'}.`,
        at: now,
      });
      return { status: 'in_progress', visit: { startedAt: now } };
    });
  }

  // Saves the on-site checks and notes as the officer goes. Both are encrypted.
  async saveFindings(
    officerId: string,
    caseId: string,
    findings: { checks?: FieldCheck[]; notes?: string | null },
  ): Promise<VerificationCase> {
    return this.move(officerId, caseId, WORKING, 'take findings', (_now, current) => {
      const offList = checksOffList(current.subjectType, findings.checks ?? []);
      if (offList.length > 0) throw checksNotOnList(offList);
      return Promise.resolve(findings);
    });
  }

  async beginEvidenceUpload(
    officerId: string,
    caseId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    const verification = await this.get(officerId, caseId);
    if (!WORKING.includes(verification.status)) throw wrongStatus('take evidence');
    return this.deps.uploads.begin(EVIDENCE_UPLOAD, officerId, file);
  }

  async addEvidence(
    officerId: string,
    caseId: string,
    input: { key: string; label: string | null },
  ): Promise<CaseEvidence> {
    const upload = await this.deps.uploads.confirm(EVIDENCE_UPLOAD, officerId, input.key);
    return this.deps.db.transaction(async () => {
      await this.lockedWorking(officerId, caseId);
      if ((await this.deps.cases.listEvidence(caseId)).length >= MAX_EVIDENCE) {
        throw tooMuchEvidence(MAX_EVIDENCE);
      }
      return this.deps.cases.addEvidence(caseId, {
        key: upload.key,
        contentType: upload.contentType,
        size: upload.size,
        label: input.label,
      });
    });
  }

  async removeEvidence(officerId: string, caseId: string, evidenceId: string): Promise<void> {
    const removed = await this.deps.db.transaction(async () => {
      await this.lockedWorking(officerId, caseId);
      return this.deps.cases.removeEvidence(caseId, evidenceId);
    });
    if (!removed) throw new NotFoundError('Evidence');
    await this.deps.uploads.discard(removed.key);
  }

  // Sends the findings to admin. They can't be edited afterwards unless admin asks for rework.
  async submit(
    officerId: string,
    caseId: string,
    { finding, title }: { finding: Finding; title: string | null },
  ): Promise<VerificationCase> {
    return this.move(officerId, caseId, WORKING, 'be submitted', async (now, current) => {
      const missing: string[] = [];
      if (!current.notes?.trim()) missing.push('notes');
      if ((await this.deps.cases.listEvidence(caseId)).length === 0) missing.push('evidence');
      if (missing.length > 0) throw findingsIncomplete(missing);
      await this.deps.cases.addEntry(caseId, {
        authorId: officerId,
        kind: current.status === 'rework' ? 'rework_submitted' : 'evidence_submitted',
        body: title ? `${finding}: ${title}` : finding,
        at: now,
      });
      return {
        status: 'evidence_submitted',
        finding,
        findingTitle: title,
        evidenceSubmittedAt: now,
        dueAt: null,
      };
    });
  }

  fileUrl(key: string): Promise<string> {
    return this.deps.uploads.downloadUrl(key);
  }

  private async lockedWorking(officerId: string, caseId: string): Promise<void> {
    await this.get(officerId, caseId);
    await this.deps.cases.lock(caseId);
    const current = await this.get(officerId, caseId);
    if (!WORKING.includes(current.status)) throw wrongStatus('take evidence');
  }

  // Runs one step on the officer's case under a lock, checking the case is in a state that allows it.
  private move(
    officerId: string,
    caseId: string,
    allowed: CaseStatus[],
    doing: string,
    step: (now: Date, current: VerificationCase) => Promise<Parameters<CaseRepository['update']>[1]>,
  ): Promise<VerificationCase> {
    return this.deps.db.transaction(async () => {
      await this.get(officerId, caseId);
      await this.deps.cases.lock(caseId);
      const current = await this.get(officerId, caseId);
      if (!allowed.includes(current.status)) throw wrongStatus(doing);
      return this.deps.cases.update(caseId, await step(this.deps.clock.now(), current));
    });
  }

  private announce(
    verification: VerificationCase,
    type: 'visit_planned',
    note: string | null,
  ): Promise<void> {
    return this.deps.events.publish('verification.activity', {
      caseId: verification.id,
      subjectId: verification.subjectId,
      subjectType: verification.subjectType,
      officerId: verification.officerId,
      type,
      note,
    });
  }
}
