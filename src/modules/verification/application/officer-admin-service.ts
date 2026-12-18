import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import { approximate, isProviderRole, NotFoundError, type GeoPoint } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { OFFICER_ACTIVE } from '../domain/case.js';
import { officerRoleClash } from '../domain/errors.js';
import type { FieldOfficer } from '../domain/officer.js';
import type { CaseRepository, OfficerRepository } from '../domain/repositories.js';

export interface OfficerInput {
  areas?: string[];
  baseState?: string | null;
  basePoint?: GeoPoint | null;
  capacity?: number;
  active?: boolean;
}

// Admin's list of field officers: adding an AskMico account as an officer, their areas and capacity, and
// switching them off. Every change is signed and kept.
export class OfficerAdminService {
  constructor(
    private readonly deps: {
      db: Database;
      officers: OfficerRepository;
      cases: CaseRepository;
      identity: IdentityApi;
      decisions: DecisionLog;
    },
  ) {}

  async list(): Promise<{ officer: FieldOfficer; activeCases: number }[]> {
    const [officers, loads] = await Promise.all([
      this.deps.officers.list(),
      this.deps.cases.activeCountByOfficer(OFFICER_ACTIVE),
    ]);
    return officers.map((officer) => ({ officer, activeCases: loads.get(officer.userId) ?? 0 }));
  }

  // Makes an existing, verified account an officer. Providers can't verify other providers.
  async add(adminId: string, email: string, input: OfficerInput): Promise<FieldOfficer> {
    const user = await this.deps.identity.findUserByEmail(email);
    if (!user || user.status !== 'active' || !user.emailVerified) throw new NotFoundError('Account');
    if (user.roles.some((role) => isProviderRole(role) || role === 'agency_staff' || role === 'vendor')) {
      throw officerRoleClash();
    }
    return this.deps.db.transaction(async () => {
      await this.deps.identity.setFieldVerifier(user.id, true);
      const officer = await this.deps.officers.save({
        userId: user.id,
        areas: input.areas ?? [],
        baseState: input.baseState ?? null,
        basePoint: input.basePoint ? approximate(input.basePoint) : null,
        capacity: input.capacity ?? 5,
        active: true,
      });
      await this.record(adminId, 'verification.officer_added', officer);
      return officer;
    });
  }

  // Updates an officer. Switching one off takes the officer role away and signs them out; their open cases
  // stay put until admin moves them.
  async update(adminId: string, userId: string, input: OfficerInput): Promise<FieldOfficer> {
    const current = await this.deps.officers.find(userId);
    if (!current) throw new NotFoundError('Officer');
    return this.deps.db.transaction(async () => {
      const officer = await this.deps.officers.save({
        userId,
        areas: input.areas ?? current.areas,
        baseState: input.baseState !== undefined ? input.baseState : current.baseState,
        basePoint:
          input.basePoint !== undefined ? input.basePoint && approximate(input.basePoint) : current.basePoint,
        capacity: input.capacity ?? current.capacity,
        active: input.active ?? current.active,
      });
      if (officer.active !== current.active)
        await this.deps.identity.setFieldVerifier(userId, officer.active);
      await this.record(adminId, 'verification.officer_updated', officer);
      return officer;
    });
  }

  private record(adminId: string, action: string, officer: FieldOfficer): Promise<void> {
    return this.deps.decisions.record({
      adminId,
      action,
      subjectType: 'field_officer',
      subjectId: officer.userId,
      details: {
        areas: officer.areas,
        baseState: officer.baseState,
        capacity: officer.capacity,
        active: officer.active,
      },
    });
  }
}
