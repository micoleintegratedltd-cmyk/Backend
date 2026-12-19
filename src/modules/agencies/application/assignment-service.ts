import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { firstName, NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { JobsApi, JobSummary } from '../../jobs/index.js';
import {
  LIVE,
  RESPOND_HOURS,
  STAFFABLE_JOB_STATUSES,
  lagosWeekday,
  type Assignment,
} from '../domain/assignments.js';
import {
  jobNotStaffable,
  notAgencyJob,
  notOnJob,
  oneLead,
  staffNotSuitable,
  wrongAssignmentStatus,
} from '../domain/errors.js';
import type { AssignmentRepository, RoleRepository, StaffRepository } from '../domain/repositories.js';
import type { AgencyRole } from '../domain/roles.js';
import type { StaffMember } from '../domain/staff.js';
import type { AgencyAccess } from './access-service.js';

const HOUR_MS = 60 * 60 * 1000;

export interface AssignmentServiceDeps {
  db: Database;
  jobs: JobsApi;
  staff: StaffRepository;
  roles: RoleRepository;
  assignments: AssignmentRepository;
  events: EventBus;
  clock: Clock;
  logger: Logger;
}

// Why someone can't take the job, or null if they can. Anyone who can assign jobs can supervise any job;
// others need the job's service in their skills. Either way they must work on the job's day.
export function unsuitableBecause(member: StaffMember, role: AgencyRole, job: JobSummary): string | null {
  if (member.status !== 'active') return 'they are not active';
  const supervisor = role.permissions.includes('assign_jobs');
  if (!supervisor && !role.permissions.includes('update_jobs')) return 'their role does not work on jobs';
  if (!supervisor && !member.skills.includes(job.categoryId)) return "this service isn't one of their skills";
  if (job.visitStartsAt && !member.workingDays.includes(lagosWeekday(job.visitStartsAt))) {
    return "they don't work on the job's day";
  }
  return null;
}

// Putting staff on the agency's paid jobs, and their answers: acknowledged or declined within 2 hours.
export class AssignmentService {
  constructor(private readonly deps: AssignmentServiceDeps) {}

  // The agency's job, or a refusal if it belongs to someone else.
  async agencyJob(agencyId: string, jobId: string): Promise<JobSummary> {
    const job = await this.deps.jobs.get(jobId);
    if (!job) throw new NotFoundError('Job');
    if (job.providerId !== agencyId) throw notAgencyJob();
    return job;
  }

  // Everyone on the books who could take the job, the best fits first, with the reason for anyone who can't.
  async suitable(access: AgencyAccess, jobId: string) {
    const { staff, roles, assignments } = this.deps;
    const job = await this.agencyJob(access.agencyId, jobId);
    const [members, roleList, busy] = await Promise.all([
      staff.list(access.agencyId, { statuses: ['active'] }),
      roles.list(access.agencyId),
      assignments.liveCounts(access.agencyId),
    ]);
    const rolesById = new Map(roleList.map((role) => [role.id, role]));
    const rows = members.flatMap((member) => {
      const role = rolesById.get(member.roleId);
      if (!role) return [];
      return [
        { member, role, reason: unsuitableBecause(member, role, job), liveJobs: busy.get(member.id) ?? 0 },
      ];
    });
    rows.sort((a, b) => Number(a.reason !== null) - Number(b.reason !== null) || a.liveJobs - b.liveJobs);
    return { job, rows };
  }

  // Adds people to the job's team. Exactly one person leads; naming a new lead takes over from the old one.
  async assign(
    access: AgencyAccess,
    jobId: string,
    team: { staffId: string; lead: boolean }[],
  ): Promise<Assignment[]> {
    const { db, staff, roles, assignments, clock } = this.deps;
    const job = await this.agencyJob(access.agencyId, jobId);
    if (!STAFFABLE_JOB_STATUSES.includes(job.status)) throw jobNotStaffable();
    const people = await Promise.all(
      team.map(async ({ staffId, lead }) => {
        const member = await staff.find(access.agencyId, staffId);
        if (!member) throw new NotFoundError('Staff member');
        const role = await roles.find(access.agencyId, member.roleId);
        const why = role ? unsuitableBecause(member, role, job) : 'they have no role';
        if (why) throw staffNotSuitable(member.fullName, why);
        return { member, lead };
      }),
    );
    const now = clock.now();
    const created = await db.transaction(async () => {
      const live = (await assignments.listForJob(jobId)).filter((a) => LIVE.includes(a.status));
      const newLead = people.some((person) => person.lead);
      const leads =
        people.filter((person) => person.lead).length + (newLead ? 0 : live.filter((a) => a.lead).length);
      if (leads !== 1) throw oneLead();
      if (newLead) {
        for (const old of live.filter((a) => a.lead)) await assignments.update(old.id, { lead: false });
      }
      const added: Assignment[] = [];
      for (const { member, lead } of people) {
        if (live.some((a) => a.staffId === member.id)) continue;
        added.push(
          await assignments.create({
            agencyId: access.agencyId,
            jobId,
            staffId: member.id,
            lead,
            assignedBy: access.userId,
            respondBy: new Date(now.getTime() + RESPOND_HOURS * HOUR_MS),
            createdAt: now,
          }),
        );
      }
      return added;
    });
    await this.syncTeam(jobId);
    for (const assignment of created) {
      const member = people.find((person) => person.member.id === assignment.staffId)!.member;
      await this.announce(assignment, member, 'assigned', null);
    }
    return created;
  }

  // Takes someone off the job, for example to swap in someone else.
  async release(access: AgencyAccess, jobId: string, assignmentId: string): Promise<Assignment> {
    const { db, assignments } = this.deps;
    await this.agencyJob(access.agencyId, jobId);
    const released = await db.transaction(async () => {
      const assignment = await assignments.lock(assignmentId);
      if (assignment?.jobId !== jobId) throw new NotFoundError('Assignment');
      if (!LIVE.includes(assignment.status)) throw wrongAssignmentStatus('be released');
      return assignments.update(assignmentId, { status: 'released', lead: false });
    });
    await this.syncTeam(jobId);
    return released;
  }

  // Swaps someone off the job for someone else, who takes over as lead if the first person led.
  async replace(
    access: AgencyAccess,
    jobId: string,
    assignmentId: string,
    staffId: string,
  ): Promise<Assignment> {
    return this.deps.db.transaction(async () => {
      const old = await this.release(access, jobId, assignmentId);
      const [created] = await this.assign(access, jobId, [
        { staffId, lead: old.lead || (await this.leadless(jobId)) },
      ]);
      if (!created) throw wrongAssignmentStatus('take the same person twice');
      return created;
    });
  }

  async acknowledge(userId: string, jobId: string): Promise<Assignment> {
    return this.answer(userId, jobId, 'acknowledged', null);
  }

  async decline(userId: string, jobId: string, reason: string): Promise<Assignment> {
    return this.answer(userId, jobId, 'declined', reason);
  }

  // Assignments nobody answered in time. The agency is told so it can pick someone else.
  async sweep(): Promise<void> {
    const { db, assignments, staff, clock, logger } = this.deps;
    for (const overdue of await assignments.overdue(clock.now(), 50)) {
      try {
        const expired = await db.transaction(async () => {
          const current = await assignments.lock(overdue.id);
          if (current?.status !== 'notified' || current.respondBy >= clock.now()) return null;
          return assignments.update(current.id, { status: 'expired', lead: false });
        });
        if (!expired) continue;
        await this.syncTeam(expired.jobId);
        const member = await staff.find(expired.agencyId, expired.staffId);
        if (member) await this.announce(expired, member, 'expired', null);
      } catch (err) {
        logger.error({ err, assignmentId: overdue.id }, 'could not expire an assignment');
      }
    }
  }

  // The signed-in member of staff and their live assignment on the job.
  async onJob(userId: string, jobId: string): Promise<{ member: StaffMember; assignment: Assignment }> {
    const member = await this.deps.staff.findByUser(userId);
    if (!member || member.status === 'removed') throw notOnJob();
    const assignment = await this.deps.assignments.liveFor(jobId, member.id);
    if (!assignment) throw notOnJob();
    return { member, assignment };
  }

  private async answer(
    userId: string,
    jobId: string,
    status: 'acknowledged' | 'declined',
    reason: string | null,
  ): Promise<Assignment> {
    const { db, assignments, clock } = this.deps;
    const { member, assignment } = await this.onJob(userId, jobId);
    const answered = await db.transaction(async () => {
      const current = await assignments.lock(assignment.id);
      if (current?.status !== 'notified')
        throw wrongAssignmentStatus(status === 'declined' ? 'be declined' : 'be acknowledged');
      return assignments.update(assignment.id, {
        status,
        declineReason: reason,
        respondedAt: clock.now(),
        ...(status === 'declined' ? { lead: false } : {}),
      });
    });
    if (status === 'declined') {
      await this.syncTeam(jobId);
      await this.announce(answered, member, 'declined', reason);
    }
    return answered;
  }

  private async leadless(jobId: string): Promise<boolean> {
    const live = (await this.deps.assignments.listForJob(jobId)).filter((a) => LIVE.includes(a.status));
    return !live.some((a) => a.lead);
  }

  // Copies the live team onto the job, first names only, for the customer.
  private async syncTeam(jobId: string): Promise<void> {
    const live = (await this.deps.assignments.listForJob(jobId)).filter((a) => LIVE.includes(a.status));
    const team = await Promise.all(
      live.map(async (a) => {
        const member = await this.deps.staff.find(a.agencyId, a.staffId);
        return { firstName: member ? firstName(member.fullName) : 'Staff', lead: a.lead };
      }),
    );
    await this.deps.jobs.setTeam(jobId, team);
  }

  private announce(
    assignment: Assignment,
    member: StaffMember,
    type: 'assigned' | 'declined' | 'expired',
    note: string | null,
  ): Promise<void> {
    return this.deps.events.publish('agencies.activity', {
      agencyId: assignment.agencyId,
      jobId: assignment.jobId,
      staffUserId: member.userId,
      staffName: member.fullName,
      type,
      note,
    });
  }
}
