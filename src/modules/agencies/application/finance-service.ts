import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { NoteRepository } from '../domain/repositories.js';
import type { AgencyAccess } from './access-service.js';
import type { AssignmentService } from './assignment-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// The money side of the agency, read-only, for the owner and accountants: earnings, monthly statements,
// payouts and each job's money trail. Accountants can leave the owner notes; they can't move money.
export class FinanceService {
  constructor(
    private readonly deps: {
      payments: PaymentsApi;
      notes: NoteRepository;
      assigning: AssignmentService;
      events: EventBus;
      clock: Clock;
    },
  ) {}

  earnings(access: AgencyAccess, days: number) {
    return this.deps.payments.earnings(
      access.agencyId,
      new Date(this.deps.clock.now().getTime() - days * DAY_MS),
    );
  }

  statement(access: AgencyAccess, month: string) {
    return this.deps.payments.statement(access.agencyId, month);
  }

  payouts(access: AgencyAccess) {
    return this.deps.payments.payouts(access.agencyId);
  }

  // What the customer paid in, what is still held and what the agency was paid, for one job.
  async jobMoney(access: AgencyAccess, jobId: string) {
    const { payments, assigning } = this.deps;
    const job = await assigning.agencyJob(access.agencyId, jobId);
    const [paymentsIn, heldKobo] = await Promise.all([
      payments.listForJob(jobId),
      payments.escrowBalance(jobId),
    ]);
    return {
      job: {
        id: job.id,
        title: job.title,
        status: job.status,
        agreedTotalKobo: job.agreedTotalKobo,
        completedAt: job.completedAt,
      },
      heldKobo,
      payments: paymentsIn.map((payment) => ({
        id: payment.id,
        reference: payment.reference,
        purpose: payment.purpose,
        amountKobo: payment.amountKobo,
        status: payment.status,
        settledAt: payment.settledAt,
      })),
    };
  }

  notes(access: AgencyAccess) {
    return this.deps.notes.list(access.agencyId, 100);
  }

  // A note for the owner, about the books or one job. The owner is told.
  async addNote(access: AgencyAccess, input: { body: string; jobId: string | null }) {
    if (input.jobId) await this.deps.assigning.agencyJob(access.agencyId, input.jobId);
    const note = await this.deps.notes.create({
      agencyId: access.agencyId,
      authorId: access.userId,
      jobId: input.jobId,
      body: input.body,
      createdAt: this.deps.clock.now(),
    });
    await this.deps.events.publish('agencies.activity', {
      agencyId: access.agencyId,
      jobId: input.jobId,
      staffUserId: access.userId,
      staffName: access.staff?.fullName ?? 'Your accountant',
      type: 'finance_note',
      note: input.body,
    });
    return note;
  }
}
