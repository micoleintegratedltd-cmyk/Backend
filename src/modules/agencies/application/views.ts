import type { Assignment, WorkSubmission } from '../domain/assignments.js';
import type { AgencyChange, PermissionRequest } from '../domain/repositories.js';
import type { AgencyRole } from '../domain/roles.js';
import type { StaffMember } from '../domain/staff.js';
import type { AgencyAccess } from './access-service.js';

export const toAccessView = (access: AgencyAccess, agencyName: string | null) => ({
  agencyId: access.agencyId,
  agencyName,
  isOwner: access.isOwner,
  role: { id: access.role.id, kind: access.role.kind, name: access.role.name },
  permissions: [...access.permissions],
  staffStatus: access.staff?.status ?? null,
});

export const toRoleView = (role: AgencyRole, people: number) => ({
  id: role.id,
  kind: role.kind,
  name: role.name,
  permissions: role.permissions,
  people,
  locked: role.kind === 'super_admin',
});

// A row on the staff list. The email is for people who manage staff.
export const toStaffView = (member: StaffMember, role: AgencyRole | undefined) => ({
  id: member.id,
  fullName: member.fullName,
  email: member.email,
  role: role ? { id: role.id, kind: role.kind, name: role.name } : null,
  skills: member.skills,
  workingDays: member.workingDays,
  status: member.status,
  hasIdDocument: member.idDocumentKey !== null,
  inviteExpiresAt: member.status === 'invited' ? member.inviteExpiresAt : null,
  acceptedAt: member.acceptedAt,
  activatedAt: member.activatedAt,
  // Why they were deactivated or removed, or declined the invite.
  statusReason: member.statusReason,
  statusNote: member.statusNote,
  createdAt: member.createdAt,
});

export const toChangeView = (change: AgencyChange) => ({
  id: change.id,
  kind: change.kind,
  actorId: change.actorId,
  staffId: change.staffId,
  roleId: change.roleId,
  details: change.details,
  at: change.createdAt,
});

export const toRequestView = (request: PermissionRequest) => ({
  id: request.id,
  staffId: request.staffId,
  roleId: request.roleId,
  requestedBy: request.requestedBy,
  note: request.note,
  status: request.status,
  decidedAt: request.decidedAt,
  createdAt: request.createdAt,
});

export const toAssignmentView = (assignment: Assignment, member: StaffMember | null) => ({
  id: assignment.id,
  jobId: assignment.jobId,
  staff: member ? { id: member.id, fullName: member.fullName } : null,
  lead: assignment.lead,
  status: assignment.status,
  declineReason: assignment.declineReason,
  respondBy: assignment.respondBy,
  respondedAt: assignment.respondedAt,
  createdAt: assignment.createdAt,
});

export const toSubmissionView = (submission: WorkSubmission, photoUrls: string[]) => ({
  id: submission.id,
  staffId: submission.staffId,
  note: submission.note,
  photos: photoUrls,
  status: submission.status,
  reviewNote: submission.reviewNote,
  reviewedAt: submission.reviewedAt,
  createdAt: submission.createdAt,
});
