import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { WorkSubmission } from '../domain/assignments.js';
import { noSubmission } from '../domain/errors.js';
import type {
  AssignmentRepository,
  ReportRepository,
  StaffRepository,
  SubmissionRepository,
} from '../domain/repositories.js';
import type { AgencyAccess } from './access-service.js';
import type { AssignmentService } from './assignment-service.js';

export interface ReviewServiceDeps {
  db: Database;
  jobs: JobsApi;
  staff: StaffRepository;
  assignments: AssignmentRepository;
  submissions: SubmissionRepository;
  reports: ReportRepository;
  assigning: AssignmentService;
  events: EventBus;
  clock: Clock;
}

// The agency's look at a job its staff are on, and its answer to finished work: approve it, which asks the
// customer to confirm, or send it back for correction.
export class ReviewService {
  constructor(private readonly deps: ReviewServiceDeps) {}

  async overview(access: AgencyAccess, jobId: string) {
    const { jobs, assignments, submissions, reports, assigning } = this.deps;
    await assigning.agencyJob(access.agencyId, jobId);
    const [job, team, work, problems] = await Promise.all([
      jobs.workView(jobId),
      assignments.listForJob(jobId),
      submissions.listForJob(jobId),
      reports.listForJob(jobId),
    ]);
    return { job, team, work, problems };
  }

  // Sends the proof to the customer as the agency's completion. They then confirm or raise a dispute.
  async approve(access: AgencyAccess, jobId: string, note: string | null): Promise<WorkSubmission> {
    const { db, jobs, submissions, clock } = this.deps;
    await this.deps.assigning.agencyJob(access.agencyId, jobId);
    const approved = await db.transaction(async () => {
      const pending = await this.lockPending(jobId);
      await jobs.complete(access.agencyId, jobId, { note: note ?? pending.note, photos: pending.photoKeys });
      return submissions.review(pending.id, {
        status: 'approved',
        reviewNote: note,
        reviewedBy: access.userId,
        reviewedAt: clock.now(),
      });
    });
    await this.announce(approved, 'work_approved', note);
    return approved;
  }

  async sendBack(access: AgencyAccess, jobId: string, note: string): Promise<WorkSubmission> {
    const { db, submissions, clock } = this.deps;
    await this.deps.assigning.agencyJob(access.agencyId, jobId);
    const returned = await db.transaction(async () => {
      const pending = await this.lockPending(jobId);
      return submissions.review(pending.id, {
        status: 'returned',
        reviewNote: note,
        reviewedBy: access.userId,
        reviewedAt: clock.now(),
      });
    });
    await this.announce(returned, 'work_returned', note);
    return returned;
  }

  private async lockPending(jobId: string): Promise<WorkSubmission> {
    const pending = await this.deps.submissions.pendingFor(jobId);
    if (!pending) throw noSubmission();
    const locked = await this.deps.submissions.lock(pending.id);
    if (locked?.status !== 'pending') throw noSubmission();
    return locked;
  }

  private async announce(
    submission: WorkSubmission,
    type: 'work_approved' | 'work_returned',
    note: string | null,
  ) {
    const member = await this.deps.staff.find(submission.agencyId, submission.staffId);
    if (!member) throw new NotFoundError('Staff member');
    await this.deps.events.publish('agencies.activity', {
      agencyId: submission.agencyId,
      jobId: submission.jobId,
      staffUserId: member.userId,
      staffName: member.fullName,
      type,
      note,
    });
  }
}
