import { hashToken } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { cannotJoin, inviteInvalid, wrongStaffStatus } from '../domain/errors.js';
import type { ChangeLog, RoleRepository, StaffRepository } from '../domain/repositories.js';
import type { InviteDeclineReason, StaffMember, Weekday } from '../domain/staff.js';

export const STAFF_ID_UPLOAD: UploadKind = {
  prefix: 'agencies/ids',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'application/pdf'],
};

// Roles that already make an account a provider, or someone else's staff.
const TAKEN_ROLES = ['artisan', 'sme', 'agency', 'vendor', 'agency_staff'];

// The invited person's side: opening the invite, joining from their own account and adding their ID.
export class JoiningService {
  constructor(
    private readonly deps: {
      db: Database;
      staff: StaffRepository;
      roles: RoleRepository;
      changes: ChangeLog;
      identity: IdentityApi;
      businesses: BusinessesApi;
      uploads: Uploads;
      clock: Clock;
      events: EventBus;
    },
  ) {}

  // What the invite link shows before the person signs in.
  async preview(token: string) {
    const member = await this.openInvite(token);
    const [role, business] = await Promise.all([
      this.deps.roles.find(member.agencyId, member.roleId),
      this.deps.businesses.planSubject(member.agencyId),
    ]);
    return {
      agencyName: business?.name ?? null,
      fullName: member.fullName,
      role: role?.name ?? null,
      expiresAt: member.inviteExpiresAt,
    };
  }

  // Joins from the person's own account. It must use the invited email, and it can't already be a provider or
  // someone else's staff.
  async accept(userId: string, token: string): Promise<StaffMember> {
    const { db, staff, identity, clock } = this.deps;
    const member = await this.openInvite(token);
    const user = await identity.getUser(userId);
    if (user?.status !== 'active') throw inviteInvalid();
    if (user.email.trim().toLowerCase() !== member.email.trim().toLowerCase()) throw inviteInvalid();
    if (user.roles.some((role) => TAKEN_ROLES.includes(role))) throw cannotJoin();
    if (await staff.findByUser(userId)) throw cannotJoin();
    return db.transaction(async () => {
      const locked = await staff.lock(member.id);
      if (locked?.status !== 'invited') throw inviteInvalid();
      await identity.setAgencyStaff(userId, true);
      const joined = await staff.update(member.id, {
        userId,
        status: 'pending',
        acceptedAt: clock.now(),
        inviteTokenHash: null,
        inviteExpiresAt: null,
      });
      await this.log(joined, userId, 'invite_accepted');
      return joined;
    });
  }

  // Saying no from the invite link, signed in or not. The owner hears why.
  async decline(token: string, why: { reason: InviteDeclineReason; note: string | null }): Promise<void> {
    const { db, staff, events } = this.deps;
    const member = await this.openInvite(token);
    const declined = await db.transaction(async () => {
      const locked = await staff.lock(member.id);
      if (locked?.status !== 'invited') throw inviteInvalid();
      const updated = await staff.update(member.id, {
        status: 'declined',
        inviteTokenHash: null,
        inviteExpiresAt: null,
        statusReason: why.reason,
        statusNote: why.note,
      });
      await this.log(updated, null, 'invite_declined', { reason: why.reason, note: why.note });
      return updated;
    });
    await events.publish('agencies.activity', {
      agencyId: declined.agencyId,
      jobId: null,
      staffUserId: null,
      staffName: declined.fullName,
      type: 'invite_declined',
      note: why.note ?? why.reason.replaceAll('_', ' '),
    });
  }

  // A member of staff fixing their own name or the days they work.
  async updateOwnProfile(
    userId: string,
    input: { fullName?: string; workingDays?: Weekday[] },
  ): Promise<StaffMember> {
    const { db, staff } = this.deps;
    const member = await staff.findByUser(userId);
    if (!member || !['pending', 'active', 'inactive'].includes(member.status)) {
      throw wrongStaffStatus('change your profile');
    }
    return db.transaction(async () => {
      const updated = await staff.update(member.id, input);
      await this.log(updated, userId, 'profile_updated', input);
      return updated;
    });
  }

  beginIdUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(STAFF_ID_UPLOAD, userId, file);
  }

  // The staff member's ID document, which the agency checks before activating them.
  async addIdDocument(userId: string, key: string): Promise<StaffMember> {
    const { staff, uploads } = this.deps;
    const member = await staff.findByUser(userId);
    if (!member || !['pending', 'inactive', 'active'].includes(member.status))
      throw wrongStaffStatus('add an ID');
    const upload = await uploads.confirm(STAFF_ID_UPLOAD, userId, key);
    const saved = await staff.update(member.id, { idDocumentKey: upload.key });
    if (member.idDocumentKey) await uploads.discard(member.idDocumentKey);
    await this.log(saved, userId, 'id_uploaded');
    return saved;
  }

  idDocumentUrl(member: StaffMember): Promise<string | null> {
    return member.idDocumentKey ? this.deps.uploads.downloadUrl(member.idDocumentKey) : Promise.resolve(null);
  }

  private async openInvite(token: string): Promise<StaffMember> {
    const member = await this.deps.staff.findByInvite(hashToken(token).toString('hex'));
    const now = this.deps.clock.now();
    if (member?.status !== 'invited' || !member.inviteExpiresAt || member.inviteExpiresAt < now) {
      throw inviteInvalid();
    }
    return member;
  }

  private log(
    member: StaffMember,
    actorId: string | null,
    kind: string,
    details: Record<string, unknown> = {},
  ) {
    return this.deps.changes.add({
      agencyId: member.agencyId,
      actorId,
      staffId: member.id,
      roleId: null,
      kind,
      details,
      createdAt: this.deps.clock.now(),
    });
  }
}
