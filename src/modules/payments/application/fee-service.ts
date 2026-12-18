import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { Kobo } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { feeOn, payeeForRoles, type FeePayee, type FeeRate } from '../domain/fees.js';
import type { FeeRateRepository } from '../domain/repositories.js';

// AskMico's fee on money released to artisans, businesses and vendors. Each kind of payee has its own rate.
export class FeeService {
  constructor(
    private readonly deps: {
      db: Database;
      rates: FeeRateRepository;
      identity: IdentityApi;
      decisions: DecisionLog;
    },
  ) {}

  list(): Promise<FeeRate[]> {
    return this.deps.rates.list();
  }

  // Changes one rate and keeps a signed record of who changed it and from what.
  async set(adminId: string, payee: FeePayee, basisPoints: number): Promise<FeeRate> {
    const { db, rates, decisions } = this.deps;
    return db.transaction(async () => {
      const before = await rates.basisPoints(payee);
      const rate = await rates.set(payee, basisPoints, adminId);
      await decisions.record({
        adminId,
        action: 'payments.fee_changed',
        subjectType: 'fee_rate',
        subjectId: adminId,
        details: { payee, fromBasisPoints: before, toBasisPoints: basisPoints },
      });
      return rate;
    });
  }

  // The fee on money released to this provider, from the kind of provider they are.
  async providerFee(providerId: string, amount: Kobo): Promise<Kobo> {
    const user = await this.deps.identity.getUser(providerId);
    return feeOn(amount, await this.deps.rates.basisPoints(payeeForRoles(user?.roles ?? [])));
  }

  async payeeFee(payee: FeePayee, amount: Kobo): Promise<Kobo> {
    return feeOn(amount, await this.deps.rates.basisPoints(payee));
  }
}
