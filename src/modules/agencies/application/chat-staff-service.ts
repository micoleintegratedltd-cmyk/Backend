import { firstName } from '../../../shared/kernel/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { Assignment } from '../domain/assignments.js';
import type { AssignmentRepository, RoleRepository, StaffRepository } from '../domain/repositories.js';

export interface ChatStaffDeps {
  jobs: JobsApi;
  staff: StaffRepository;
  roles: RoleRepository;
  assignments: AssignmentRepository;
}

// Most jobs one person is on at a time that we look through for their chats.
const JOBS_PER_PERSON = 100;

// Which staff can talk to the customer in a job's chat: the same people who can work on the job. They are on
// it, have acknowledged it, are active, and their role lets them update jobs.
export class ChatStaffService {
  constructor(private readonly deps: ChatStaffDeps) {}

  async forProject(projectId: string, ownerId: string): Promise<{ userId: string; firstName: string }[]> {
    const { jobs, assignments } = this.deps;
    const job = await jobs.findForProject(projectId, ownerId);
    if (!job) return [];
    const people: { userId: string; firstName: string }[] = [];
    for (const assignment of await assignments.listForJob(job.id)) {
      const person = await this.canChat(assignment);
      if (person) people.push(person);
    }
    return people;
  }

  // The projects whose chats this person can join, with the agency each belongs to.
  async projectsFor(userId: string): Promise<{ projectId: string; ownerId: string }[]> {
    const { jobs, staff, assignments } = this.deps;
    const member = await staff.findByUser(userId);
    if (!member) return [];
    const list: { projectId: string; ownerId: string }[] = [];
    for (const assignment of await assignments.listForStaff(member.id, ['acknowledged'], JOBS_PER_PERSON)) {
      if (!(await this.canChat(assignment))) continue;
      const job = await jobs.get(assignment.jobId);
      if (job) list.push({ projectId: job.projectId, ownerId: job.providerId });
    }
    return list;
  }

  private async canChat(assignment: Assignment): Promise<{ userId: string; firstName: string } | null> {
    if (assignment.status !== 'acknowledged') return null;
    const member = await this.deps.staff.find(assignment.agencyId, assignment.staffId);
    if (!member?.userId || member.status !== 'active') return null;
    const role = await this.deps.roles.find(member.agencyId, member.roleId);
    if (!role?.permissions.includes('update_jobs')) return null;
    return { userId: member.userId, firstName: firstName(member.fullName) };
  }
}
