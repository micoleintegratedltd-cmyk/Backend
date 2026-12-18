import { AppError, ConflictError, DomainRuleError, ForbiddenError } from '../../../shared/kernel/index.js';

export const notAnAgency = () =>
  new ForbiddenError('role_required', 'Only agencies and their staff can open this.');

export const missingPermission = () =>
  new ForbiddenError('permission_required', 'Your role in this agency does not allow this.');

export const ownerOnly = () => new ForbiddenError('owner_only', 'Only the agency owner can do this.');

export const staffLimitReached = (limit: number) =>
  new DomainRuleError(
    'staff_limit',
    `Your plan allows ${limit} staff. Remove someone or upgrade your plan to add more.`,
  );

export const alreadyInvited = () =>
  new ConflictError('already_invited', 'Someone with this email is already on your staff list.');

export const inviteInvalid = () =>
  new AppError(
    404,
    'invite_invalid',
    'This invite has expired or was already used. Ask the agency for a new one.',
  );

export const cannotJoin = () =>
  new DomainRuleError(
    'role_clash',
    'This account works on AskMico as a provider or for another agency, so it cannot join this one.',
  );

export const wrongStaffStatus = (doing: string) =>
  new ConflictError('staff_status', `This staff member can't ${doing} right now.`);

export const idDocumentMissing = () =>
  new DomainRuleError('id_missing', 'The staff member must upload an ID document before you activate them.');

export const roleInUse = () =>
  new ConflictError('role_in_use', 'Move staff off this role before you delete it.');

export const roleLocked = () =>
  new ConflictError('role_locked', 'The standard roles can be renamed or narrowed, not deleted.');
