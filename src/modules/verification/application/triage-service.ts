import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import {
  CORRECTION_DAYS,
  REWORK_DAYS,
  OFFICER_ACTIVE,
  type CaseDocument,
  type CaseStatus,
  type VerificationCase,
} from '../domain/case.js';
import { notAnOfficer, wrongStatus } from '../domain/errors.js';
import { pickOfficer } from '../domain/officer.js';
import type { CaseRepository, OfficerRepository } from '../domain/repositories.js';
import type { Subjects } from './subjects.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// When admin can still look at documents, choose a field check or move the officer side along.
const DOCUMENT_REVIEW: CaseStatus[] = [
  'pending',
  'needs_documents',
  'awaiting_officer',
  'paused',
  'evidence_submitted',
];
const ASSIGNABLE: CaseStatus[] = [
  'pending',
  'awaiting_officer',
  'assigned',
  'visit_planned',
  'paused',
  'rework',
];

export interface TriageServiceDeps {
  db: Database;
  cases: CaseRepository;
  officers: OfficerRepository;
  subjects: Subjects;
  events: EventBus;
  clock: Clock;
}

// Admin's work on a case before the decision: checking documents, choosing whether an officer visits,
// assigning one, answering officers and asking for rework.
export class TriageService {
  constructor(private readonly deps: TriageServiceDeps) {}

  async get(caseId: string): Promise<VerificationCase> {
    const verification = await this.deps.cases.find(caseId);
    if (!verification) throw new NotFoundError('Case');
    return verification;
  }

  // Accepts a document or asks for a replacement. The first replacement request sends the case back to the
  // provider with 14 days to fix it.
  async reviewDocument(
    adminId: string,
    caseId: string,
    documentId: string,
    review: { status: 'accepted' | 'replace'; note: string | null },
  ): Promise<CaseDocument> {
    const { cases, clock } = this.deps;
    let sentBack: VerificationCase | null = null;
    const document = await this.deps.db.transaction(async () => {
      const verification = await this.locked(caseId, DOCUMENT_REVIEW, 'have its documents reviewed');
      const now = clock.now();
      const reviewed = await cases.reviewDocument(caseId, documentId, { ...review, at: now });
      if (!reviewed) throw new NotFoundError('Document');
      await cases.addEntry(caseId, {
        authorId: adminId,
        kind: review.status === 'accepted' ? 'document_accepted' : 'document_replace',
        body: review.note,
        at: now,
      });
      if (review.status === 'replace' && verification.status === 'pending') {
        sentBack = await cases.update(caseId, {
          status: 'needs_documents',
          dueAt: new Date(now.getTime() + CORRECTION_DAYS * DAY_MS),
        });
      }
      return reviewed;
    });
    if (sentBack) await this.announce(sentBack, 'documents_need_replacing', review.note);
    return document;
  }

  // Chooses whether an officer visits. A visit is assigned straight away to the best officer free nearby.
  async setFieldCheck(adminId: string, caseId: string, needed: boolean): Promise<VerificationCase> {
    const { cases, clock } = this.deps;
    // Where the business or workshop is doesn't change with this case, so it's read before the lock.
    const place = await this.deps.subjects.describe(await this.get(caseId));
    const result = await this.deps.db.transaction(async () => {
      await this.locked(caseId, ['pending'], 'change its field check');
      const now = clock.now();
      await cases.addEntry(caseId, {
        authorId: adminId,
        kind: needed ? 'field_check_needed' : 'documents_only',
        at: now,
      });
      if (!needed) return { updated: await cases.update(caseId, { fieldCheck: false }), assigned: false };

      // One connection serves the whole transaction, so these run one after the other.
      const officers = await this.deps.officers.list();
      const loads = await cases.activeCountByOfficer(OFFICER_ACTIVE);
      const pick = pickOfficer(
        officers.map((officer) => ({ officer, activeCases: loads.get(officer.userId) ?? 0 })),
        { point: place.point, area: place.area },
      );
      if (!pick) {
        await cases.addEntry(caseId, { authorId: null, kind: 'no_officer_nearby', at: now });
        return {
          updated: await cases.update(caseId, { fieldCheck: true, status: 'awaiting_officer' }),
          assigned: false,
        };
      }
      await cases.addEntry(caseId, {
        authorId: null,
        kind: 'auto_assigned',
        body: pick.officer.userId,
        at: now,
      });
      return {
        updated: await cases.update(caseId, {
          fieldCheck: true,
          ...this.assignment(pick.officer.userId, null, now),
        }),
        assigned: true,
      };
    });
    if (result.assigned) await this.announce(result.updated, 'officer_assigned', null);
    return result.updated;
  }

  // Gives the case to an officer, or moves it to another one. The visit starts again from planning.
  async assign(
    adminId: string,
    caseId: string,
    officerId: string,
    instructions: string | null,
  ): Promise<VerificationCase> {
    const officer = await this.deps.officers.find(officerId);
    if (!officer?.active) throw notAnOfficer();
    const updated = await this.deps.db.transaction(async () => {
      const verification = await this.locked(caseId, ASSIGNABLE, 'be assigned');
      const now = this.deps.clock.now();
      await this.deps.cases.addEntry(caseId, {
        authorId: adminId,
        kind: verification.officerId ? 'reassigned' : 'assigned',
        body: instructions,
        at: now,
      });
      return this.deps.cases.update(caseId, {
        fieldCheck: true,
        ...this.assignment(officerId, instructions, now),
      });
    });
    await this.announce(updated, 'officer_assigned', instructions);
    return updated;
  }

  // Admin's reply to an officer's question or concern, kept in the case history.
  async answer(adminId: string, caseId: string, body: string): Promise<void> {
    await this.get(caseId);
    await this.deps.cases.addEntry(caseId, {
      authorId: adminId,
      kind: 'answer',
      body,
      at: this.deps.clock.now(),
    });
  }

  // Lets a paused visit go ahead with the same officer, who plans it again.
  async resume(adminId: string, caseId: string, body: string | null): Promise<VerificationCase> {
    const updated = await this.deps.db.transaction(async () => {
      const verification = await this.locked(caseId, ['paused'], 'resume');
      if (!verification.officerId) throw wrongStatus('resume without an officer');
      const now = this.deps.clock.now();
      await this.deps.cases.addEntry(caseId, { authorId: adminId, kind: 'resumed', body, at: now });
      return this.deps.cases.update(
        caseId,
        this.assignment(verification.officerId, verification.instructions, now),
      );
    });
    await this.announce(updated, 'officer_assigned', body);
    return updated;
  }

  // Sends the officer's evidence back with what admin still needs, and how many days they have to redo it.
  async requestRework(
    adminId: string,
    caseId: string,
    instructions: string,
    days = REWORK_DAYS,
  ): Promise<VerificationCase> {
    const updated = await this.deps.db.transaction(async () => {
      await this.locked(caseId, ['evidence_submitted'], 'go back to the officer');
      const now = this.deps.clock.now();
      await this.deps.cases.addEntry(caseId, {
        authorId: adminId,
        kind: 'rework_requested',
        body: instructions,
        at: now,
      });
      return this.deps.cases.update(caseId, {
        status: 'rework',
        instructions,
        dueAt: new Date(now.getTime() + days * DAY_MS),
      });
    });
    await this.announce(updated, 'rework_requested', instructions);
    return updated;
  }

  private assignment(officerId: string, instructions: string | null, at: Date) {
    return {
      status: 'assigned' as const,
      officerId,
      instructions,
      assignedAt: at,
      visit: { startsAt: null, endsAt: null, message: null, status: null, reply: null, startedAt: null },
    };
  }

  private async locked(caseId: string, allowed: CaseStatus[], doing: string): Promise<VerificationCase> {
    await this.get(caseId);
    await this.deps.cases.lock(caseId);
    const verification = await this.get(caseId);
    if (!allowed.includes(verification.status)) throw wrongStatus(doing);
    return verification;
  }

  private announce(
    verification: VerificationCase,
    type: 'documents_need_replacing' | 'officer_assigned' | 'rework_requested',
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
