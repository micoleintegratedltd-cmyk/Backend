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
  actorId: string;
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
