import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload } from '../../../shared/storage/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { Assignment, WorkSubmission } from '../domain/assignments.js';
import {
  missingPermission,
  submissionPending,
  tasksNotDone,
  wrongAssignmentStatus,
} from '../domain/errors.js';
import type {
  AssignmentRepository,
  ReportRepository,
  RoleRepository,
  StaffRepository,
  SubmissionRepository,
} from '../domain/repositories.js';
import type { StaffMember } from '../domain/staff.js';
import type { AssignmentService } from './assignment-service.js';

export interface StaffWorkServiceDeps {
  db: Database;
  jobs: JobsApi;
  staff: StaffRepository;
  roles: RoleRepository;
  assignments: AssignmentRepository;
  submissions: SubmissionRepository;
  reports: ReportRepository;
  assigning: AssignmentService;
  events: EventBus;
  clock: Clock;
}

// The staff app: the jobs someone is on, and the work they do on them. Each step acts for the agency
// once the person has acknowledged the job and their role lets them update jobs.
export class StaffWorkService {
  constructor(private readonly deps: StaffWorkServiceDeps) {}

  async myJobs(userId: string) {
    const member = await this.deps.staff.findByUser(userId);
    if (!member) return [];
    const list = await this.deps.assignments.listForStaff(
      member.id,
      ['notified', 'acknowledged', 'declined', 'expired', 'released'],
      100,
    );
    return Promise.all(
      list.map(async (assignment) => ({ assignment, job: await this.deps.jobs.get(assignment.jobId) })),
    );
  }

  // The job as the person sees it, while they are on it.
  async view(userId: string, jobId: string) {
    const { assignment } = await this.deps.assigning.onJob(userId, jobId);
    // The work sent for review comes back with the agency's answer, so a returned job shows its note.
    const job = await this.deps.jobs.workView(jobId);
    return { assignment, job, work: await this.deps.submissions.listForJob(jobId) };
  }

  async beginUpload(
    userId: string,
    jobId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    const { member } = await this.working(userId, jobId);
    return this.deps.jobs.beginUpload(member.agencyId, jobId, file);
  }

  async checkIn(userId: string, jobId: string): Promise<void> {
    const { member } = await this.working(userId, jobId);
    await this.deps.jobs.checkIn(member.agencyId, jobId);
  }

  async setTasks(userId: string, jobId: string, tasks: { title: string; estimateMinutes: number | null }[]) {
    const { member } = await this.working(userId, jobId);
    await this.deps.jobs.setTasks(member.agencyId, jobId, tasks);
  }

  async start(userId: string, jobId: string): Promise<void> {
    const { member } = await this.working(userId, jobId);
    await this.deps.jobs.start(member.agencyId, jobId);
  }

  async tick(
    userId: string,
    jobId: string,
    taskId: string,
    input: { done: boolean; note: string | null; photo: string | null },
  ): Promise<void> {
    const { member } = await this.working(userId, jobId);
    await this.deps.jobs.tickTask(member.agencyId, jobId, taskId, input);
  }

  async postUpdate(userId: string, jobId: string, input: { note: string; photos: string[] }): Promise<void> {
    const { member } = await this.working(userId, jobId);
    await this.deps.jobs.postUpdate(member.agencyId, jobId, input);
  }

  // A problem on site, for the agency to sort out.
  async reportProblem(userId: string, jobId: string, body: string): Promise<void> {
    const { member } = await this.deps.assigning.onJob(userId, jobId);
    await this.deps.reports.create({
      agencyId: member.agencyId,
      jobId,
      staffId: member.id,
      body,
      createdAt: this.deps.clock.now(),
    });
    await this.announce(member, jobId, 'problem_reported', body);
  }

  // Sends the finished work to the agency with proof. The agency approves it before the customer confirms.
  async submit(
    userId: string,
    jobId: string,
    input: { note: string | null; photos: string[] },
  ): Promise<WorkSubmission> {
    const { db, jobs, submissions, clock } = this.deps;
    const { member } = await this.working(userId, jobId);
    const view = await jobs.workView(jobId);
    if (view?.status !== 'in_progress')
      throw wrongAssignmentStatus('be marked done while work is not in progress');
    if (view.tasks.some((task) => !task.done)) throw tasksNotDone();
    const submission = await db.transaction(async () => {
      if (await submissions.pendingFor(jobId)) throw submissionPending();
      return submissions.create({
        agencyId: member.agencyId,
        jobId,
        staffId: member.id,
        note: input.note,
        photoKeys: input.photos,
        createdAt: clock.now(),
      });
    });
    await this.announce(member, jobId, 'work_submitted', input.note);
    return submission;
  }

  // On the job, acknowledged, and allowed to update jobs.
  private async working(
    userId: string,
    jobId: string,
  ): Promise<{ member: StaffMember; assignment: Assignment }> {
    const onJob = await this.deps.assigning.onJob(userId, jobId);
    if (onJob.assignment.status !== 'acknowledged') {
      throw wrongAssignmentStatus('take work before you acknowledge it');
    }
    const role = await this.deps.roles.find(onJob.member.agencyId, onJob.member.roleId);
    if (onJob.member.status !== 'active' || !role?.permissions.includes('update_jobs'))
      throw missingPermission();
    return onJob;
  }

  private announce(
    member: StaffMember,
    jobId: string,
    type: 'work_submitted' | 'problem_reported',
    note: string | null,
  ) {
    return this.deps.events.publish('agencies.activity', {
      agencyId: member.agencyId,
      jobId,
      staffUserId: member.userId,
      staffName: member.fullName,
      type,
      note,
    });
  }
}
