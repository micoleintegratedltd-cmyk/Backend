import type { Assignment, AssignmentStatus, StaffReport, WorkSubmission } from './assignments.js';
import type { AgencyRole, Permission, RoleKind } from './roles.js';
import type { StaffMember, StaffStatus, Weekday } from './staff.js';

export interface RoleRepository {
  // Adds the standard roles the agency doesn't have yet. Safe to call at the same time from two requests.
  seed(
    agencyId: string,
    roles: { kind: RoleKind; name: string; permissions: Permission[] }[],
    at: Date,
  ): Promise<void>;
  list(agencyId: string): Promise<AgencyRole[]>;
  find(agencyId: string, roleId: string): Promise<AgencyRole | null>;
  create(role: {
    agencyId: string;
    kind: RoleKind;
    name: string;
    permissions: Permission[];
    createdAt: Date;
  }): Promise<AgencyRole>;
  update(roleId: string, changes: { name?: string; permissions?: Permission[] }): Promise<AgencyRole>;
  remove(roleId: string): Promise<void>;
}

export type NewStaff = Pick<
  StaffMember,
  'agencyId' | 'fullName' | 'email' | 'roleId' | 'skills' | 'workingDays' | 'inviteExpiresAt' | 'createdAt'
> & { inviteTokenHash: string };

export type StaffChanges = Partial<
  Pick<
    StaffMember,
    | 'userId'
    | 'fullName'
    | 'roleId'
    | 'skills'
    | 'workingDays'
    | 'status'
    | 'inviteExpiresAt'
    | 'idDocumentKey'
    | 'acceptedAt'
    | 'activatedAt'
    | 'statusReason'
    | 'statusNote'
  >
> & { inviteTokenHash?: string | null };

export interface StaffRepository {
  create(staff: NewStaff): Promise<StaffMember>;
  find(agencyId: string, staffId: string): Promise<StaffMember | null>;
  // Locks the row until the transaction ends.
  lock(staffId: string): Promise<StaffMember | null>;
  findByUser(userId: string): Promise<StaffMember | null>;
  findByInvite(tokenHash: string): Promise<StaffMember | null>;
  findByEmail(agencyId: string, email: string): Promise<StaffMember | null>;
  list(
    agencyId: string,
    filter: { statuses?: StaffStatus[]; roleId?: string; skill?: string; day?: Weekday },
  ): Promise<StaffMember[]>;
  count(agencyId: string, statuses: StaffStatus[]): Promise<number>;
  countOnRole(roleId: string): Promise<number>;
  update(staffId: string, changes: StaffChanges): Promise<StaffMember>;
}

export interface AgencyChange {
  id: string;
  agencyId: string;
  // Null when the invited person acted from the invite link without an account.
  actorId: string | null;
  staffId: string | null;
  roleId: string | null;
  kind: string;
  details: Record<string, unknown>;
  createdAt: Date;
}

export interface ChangeLog {
  add(change: Omit<AgencyChange, 'id'>): Promise<void>;
  list(agencyId: string, filter: { staffId?: string; limit: number }): Promise<AgencyChange[]>;
}

export interface PermissionRequest {
  id: string;
  agencyId: string;
  requestedBy: string;
  staffId: string;
  roleId: string;
  note: string | null;
  status: 'pending' | 'approved' | 'rejected';
  decidedAt: Date | null;
  createdAt: Date;
}

export interface PermissionRequestRepository {
  create(
    request: Pick<
      PermissionRequest,
      'agencyId' | 'requestedBy' | 'staffId' | 'roleId' | 'note' | 'createdAt'
    >,
  ): Promise<PermissionRequest>;
  find(agencyId: string, requestId: string): Promise<PermissionRequest | null>;
  lock(requestId: string): Promise<PermissionRequest | null>;
  list(agencyId: string, status?: PermissionRequest['status']): Promise<PermissionRequest[]>;
  decide(requestId: string, status: 'approved' | 'rejected', at: Date): Promise<PermissionRequest>;
}

export interface AssignmentRepository {
  create(
    assignment: Omit<Assignment, 'id' | 'status' | 'declineReason' | 'respondedAt'>,
  ): Promise<Assignment>;
  find(agencyId: string, assignmentId: string): Promise<Assignment | null>;
  lock(assignmentId: string): Promise<Assignment | null>;
  // The person's live assignment on the job, if any.
  liveFor(jobId: string, staffId: string): Promise<Assignment | null>;
  listForJob(jobId: string): Promise<Assignment[]>;
  listForStaff(staffId: string, statuses: AssignmentStatus[], limit: number): Promise<Assignment[]>;
  // Live assignments per staff member, for how busy each one is.
  liveCounts(agencyId: string): Promise<Map<string, number>>;
  overdue(now: Date, limit: number): Promise<Assignment[]>;
  update(
    assignmentId: string,
    changes: Partial<Pick<Assignment, 'status' | 'lead' | 'declineReason' | 'respondedAt'>>,
  ): Promise<Assignment>;
}

export interface SubmissionRepository {
  create(
    submission: Pick<WorkSubmission, 'agencyId' | 'jobId' | 'staffId' | 'note' | 'photoKeys' | 'createdAt'>,
  ): Promise<WorkSubmission>;
  pendingFor(jobId: string): Promise<WorkSubmission | null>;
  lock(submissionId: string): Promise<WorkSubmission | null>;
  listForJob(jobId: string): Promise<WorkSubmission[]>;
  review(
    submissionId: string,
    review: Pick<WorkSubmission, 'status' | 'reviewNote' | 'reviewedBy' | 'reviewedAt'>,
  ): Promise<WorkSubmission>;
}

export interface ReportRepository {
  create(report: Omit<StaffReport, 'id'>): Promise<StaffReport>;
  listForJob(jobId: string): Promise<StaffReport[]>;
}

export interface AgencyNote {
  id: string;
  agencyId: string;
  authorId: string;
  jobId: string | null;
  body: string;
  createdAt: Date;
}

export interface NoteRepository {
  create(note: Omit<AgencyNote, 'id'>): Promise<AgencyNote>;
  list(agencyId: string, limit: number): Promise<AgencyNote[]>;
}
