import { generateToken, hashToken } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { Mailer } from '../../../shared/mail/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { SubscriptionsApi } from '../../subscriptions/index.js';
import {
  alreadyInvited,
  idDocumentMissing,
  missingPermission,
  staffLimitReached,
  wrongStaffStatus,
} from '../domain/errors.js';
import type {
  ChangeLog,
  PermissionRequest,
  PermissionRequestRepository,
  RoleRepository,
  StaffChanges,
  StaffRepository,
} from '../domain/repositories.js';
import { assignable, type AgencyRole } from '../domain/roles.js';
import {
  COUNTED,
  INVITE_DAYS,
  type StaffExitReason,
  type StaffMember,
  type Weekday,
} from '../domain/staff.js';
import { canHandle, type AgencyAccess } from './access-service.js';
import { staffInviteEmail } from './emails.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface StaffInput {
  fullName: string;
  email: string;
  roleId: string;
  skills: string[];
  workingDays: Weekday[];
}

export interface StaffServiceDeps {
  db: Database;
  staff: StaffRepository;
  roles: RoleRepository;
  requests: PermissionRequestRepository;
  changes: ChangeLog;
  identity: IdentityApi;
  businesses: BusinessesApi;
  subscriptions: SubscriptionsApi;
  mailer: Mailer;
  rateLimiter: RateLimiter;
  clock: Clock;
  appUrl: string;
}

// Each invite sends an email, so an agency can only send so many an hour, resends included.
const INVITE_LIMIT = { points: 30, windowSeconds: 60 * 60 };

// The reason the owner gives when deactivating or removing someone, and an optional note. Both are optional,
// so older apps that send nothing still work.
export interface StaffExit {
  reason: StaffExitReason | null;
  note: string | null;
}

// The managers' side of the staff list: inviting people, activating them after their ID check, editing,
// moving roles and removing them.
export class StaffService {
  constructor(private readonly deps: StaffServiceDeps) {}

  list(access: AgencyAccess, filter: { status?: StaffMember['status']; roleId?: string; skill?: string }) {
    return this.deps.staff.list(access.agencyId, {
      statuses: filter.status ? [filter.status] : ['invited', 'pending', 'active', 'inactive'],
      roleId: filter.roleId,
      skill: filter.skill,
    });
  }

  async get(agencyId: string, staffId: string): Promise<StaffMember> {
    const member = await this.deps.staff.find(agencyId, staffId);
    if (!member) throw new NotFoundError('Staff member');
    return member;
  }

  history(agencyId: string, staffId: string) {
    return this.deps.changes.list(agencyId, { staffId, limit: 100 });
  }

  // Emails an invite link. The person joins by accepting it from an account with the same email.
  async invite(access: AgencyAccess, input: StaffInput): Promise<StaffMember> {
    const { db, staff, subscriptions, clock } = this.deps;
    const role = await this.giveableRole(access, input.roleId);
    await this.deps.rateLimiter.consume(`agency-invite:${access.agencyId}`, INVITE_LIMIT);
    const limit = (await subscriptions.features(access.agencyId)).staffLimit;
    const token = generateToken('inv');
    const now = clock.now();
    const invited = await db.transaction(async () => {
      if ((await staff.count(access.agencyId, COUNTED)) >= limit) throw staffLimitReached(limit);
      const existing = await staff.findByEmail(access.agencyId, input.email);
      if (existing && existing.status !== 'removed') throw alreadyInvited();
      const invite = {
        inviteTokenHash: hashToken(token).toString('hex'),
        inviteExpiresAt: new Date(now.getTime() + INVITE_DAYS * DAY_MS),
      };
      const member = existing
        ? await staff.update(existing.id, {
            ...invite,
            fullName: input.fullName,
            roleId: role.id,
            skills: input.skills,
            workingDays: input.workingDays,
            status: 'invited',
            userId: null,
            idDocumentKey: null,
            acceptedAt: null,
            activatedAt: null,
          })
        : await staff.create({
            ...input,
            ...invite,
            agencyId: access.agencyId,
            roleId: role.id,
            createdAt: now,
          });
      await this.log(access, member, 'staff_invited', { role: role.name });
      return member;
    });
    await this.sendInvite(invited, role, token);
    return invited;
  }

  // A new link for someone who hasn't accepted yet. The old link stops working.
  async resendInvite(access: AgencyAccess, staffId: string): Promise<StaffMember> {
    const { db, staff, clock } = this.deps;
    const member = await this.handled(access, staffId);
    if (member.status !== 'invited') throw wrongStaffStatus('get a new invite');
    await this.deps.rateLimiter.consume(`agency-invite:${access.agencyId}`, INVITE_LIMIT);
    const token = generateToken('inv');
    const updated = await db.transaction(async () => {
      const saved = await staff.update(staffId, {
        inviteTokenHash: hashToken(token).toString('hex'),
        inviteExpiresAt: new Date(clock.now().getTime() + INVITE_DAYS * DAY_MS),
      });
      await this.log(access, saved, 'invite_resent', {});
      return saved;
    });
    const role = await this.deps.roles.find(access.agencyId, updated.roleId);
    if (role) await this.sendInvite(updated, role, token);
    return updated;
  }

  // Lets the person receive jobs, once their ID is in.
  async activate(access: AgencyAccess, staffId: string): Promise<StaffMember> {
    return this.move(
      access,
      staffId,
      ['pending', 'inactive'],
      'be activated',
      'staff_activated',
      (member) => {
        if (!member.idDocumentKey) throw idDocumentMissing();
        return {
          status: 'active',
          activatedAt: member.activatedAt ?? this.deps.clock.now(),
          statusReason: null,
          statusNote: null,
        };
      },
    );
  }

  // Keeps the person on the books but stops them getting jobs or seeing agency work.
  async deactivate(access: AgencyAccess, staffId: string, why: StaffExit): Promise<StaffMember> {
    return this.move(access, staffId, ['active'], 'be deactivated', 'staff_deactivated', () => ({
      status: 'inactive',
      statusReason: why.reason,
      statusNote: why.note,
    }));
  }

  // Takes the person off the agency. They lose the staff role and are signed out everywhere.
  async remove(access: AgencyAccess, staffId: string, why: StaffExit): Promise<StaffMember> {
    const removed = await this.move(
      access,
      staffId,
      ['invited', 'pending', 'active', 'inactive'],
      'be removed',
      'staff_removed',
      () => ({
        status: 'removed',
        inviteTokenHash: null,
        inviteExpiresAt: null,
        statusReason: why.reason,
        statusNote: why.note,
      }),
    );
    if (removed.userId) await this.deps.identity.setAgencyStaff(removed.userId, false);
    return removed;
  }

  async update(
    access: AgencyAccess,
    staffId: string,
    input: Partial<Pick<StaffInput, 'fullName' | 'skills' | 'workingDays'>>,
  ): Promise<StaffMember> {
    return this.move(
      access,
      staffId,
      ['invited', 'pending', 'active', 'inactive'],
      'be changed',
      'staff_updated',
      () => input,
    );
  }

  // The owner moves someone to another role straight away. Anyone else with staff access asks the owner.
  async changeRole(
    access: AgencyAccess,
    staffId: string,
    roleId: string,
    note: string | null,
  ): Promise<{ staff: StaffMember; request: PermissionRequest | null }> {
    const { db, staff, requests, clock } = this.deps;
    const member = await this.handled(access, staffId);
    if (member.status === 'removed') throw wrongStaffStatus('change role');
    const role = await this.assignableRole(access.agencyId, roleId);
    if (!access.isOwner) {
      const request = await db.transaction(async () => {
        const created = await requests.create({
          agencyId: access.agencyId,
          requestedBy: access.userId,
          staffId,
          roleId: role.id,
          note,
          createdAt: clock.now(),
        });
        await this.log(access, member, 'role_change_requested', { to: role.name, note });
        return created;
      });
      return { staff: member, request };
    }
    const saved = await db.transaction(async () => {
      const updated = await staff.update(staffId, { roleId: role.id });
      await this.log(access, updated, 'role_changed', {
        from: member.roleId,
        to: role.id,
        toName: role.name,
      });
      return updated;
    });
    return { staff: saved, request: null };
  }

  private async move(
    access: AgencyAccess,
    staffId: string,
    from: StaffMember['status'][],
    doing: string,
    kind: string,
    change: (member: StaffMember) => StaffChanges,
  ): Promise<StaffMember> {
    const { db, staff } = this.deps;
    await this.handled(access, staffId);
    return db.transaction(async () => {
      const member = await staff.lock(staffId);
      if (!member || !from.includes(member.status)) throw wrongStaffStatus(doing);
      const changes = change(member);
      const updated = await staff.update(staffId, changes);
      await this.log(access, updated, kind, { ...changes, inviteTokenHash: undefined });
      return updated;
    });
  }

  // The staff member, if the caller may manage someone on their role.
  private async handled(access: AgencyAccess, staffId: string): Promise<StaffMember> {
    const member = await this.get(access.agencyId, staffId);
    const role = await this.deps.roles.find(access.agencyId, member.roleId);
    if (!role || !canHandle(access, role)) throw missingPermission();
    return member;
  }

  private async assignableRole(agencyId: string, roleId: string): Promise<AgencyRole> {
    const role = await this.deps.roles.find(agencyId, roleId);
    if (!role || !assignable(role)) throw new NotFoundError('Role');
    return role;
  }

  // A role the caller is allowed to hand out.
  private async giveableRole(access: AgencyAccess, roleId: string): Promise<AgencyRole> {
    const role = await this.assignableRole(access.agencyId, roleId);
    if (!canHandle(access, role)) throw missingPermission();
    return role;
  }

  private async sendInvite(member: StaffMember, role: AgencyRole, token: string): Promise<void> {
    const business = await this.deps.businesses.planSubject(member.agencyId);
    const link = `${this.deps.appUrl.replace(/\/$/, '')}/staff-invite/${encodeURIComponent(token)}`;
    await this.deps.mailer.send(
      staffInviteEmail(member.email, member.fullName, business?.name ?? 'An agency', role.name, link),
    );
  }

  private log(access: AgencyAccess, member: StaffMember, kind: string, details: Record<string, unknown>) {
    return this.deps.changes.add({
      agencyId: access.agencyId,
      actorId: access.userId,
      staffId: member.id,
      roleId: member.roleId,
      kind,
      details,
      createdAt: this.deps.clock.now(),
    });
  }
}
