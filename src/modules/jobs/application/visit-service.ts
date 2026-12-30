import {
  NotFoundError,
  sameHours,
  VISIT_SLOT_DAYS,
  visitSlots,
  type TimeRange,
} from '../../../shared/kernel/index.js';
import { ownProposal, visitInPast, visitNotOpen } from '../domain/errors.js';
import { partyOf, type Job } from '../domain/job.js';
import type { VisitProposal } from '../domain/work.js';
import type { JobSteps, JobsContext } from './context.js';

// Providers who haven't set working hours are taken to work Monday to Saturday, 8am to 6pm.
const USUAL_HOURS = sameHours(['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], '08:00', '18:00');

// Booking the site visit once the customer has paid: either side suggests a time and the other accepts it
// or suggests another. Then the artisan checks in and writes up what they found.
export class VisitService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  // Free two-hour times in the provider's working hours over the next week, for either side to pick from.
  async slots(userId: string, jobId: string): Promise<TimeRange[]> {
    const { jobs, discovery, clock } = this.ctx;
    const job = await jobs.find(jobId);
    if (!job || !partyOf(job, userId)) throw new NotFoundError('Job');
    this.steps.expect(job, 'scheduling', 'visit_booked');
    const now = clock.now();
    const until = new Date(now.getTime() + (VISIT_SLOT_DAYS + 1) * 24 * 60 * 60 * 1000);
    const [hours, booked] = await Promise.all([
      discovery.workingHours(job.providerId),
      jobs.bookedVisits(job.providerId, now, until),
    ]);
    return visitSlots(hours.length > 0 ? hours : USUAL_HOURS, booked, now);
  }

  async propose(
    userId: string,
    jobId: string,
    input: { startsAt: Date; endsAt: Date; note: string | null },
  ): Promise<VisitProposal> {
    const { db, visits, clock } = this.ctx;
    if (input.startsAt.getTime() <= clock.now().getTime()) throw visitInPast();
    return db.transaction(async () => {
      const { job, party } = await this.steps.lockFor(userId, jobId, 'customer', 'provider');
      this.steps.expect(job, 'scheduling', 'visit_booked');
      const visit = await visits.propose({
        jobId,
        proposedBy: party,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        note: input.note,
        createdAt: clock.now(),
      });
      // Suggesting a new time for a booked visit puts the booking back on hold until it's agreed.
      if (job.status === 'visit_booked')
        await this.steps.update(job, { status: 'scheduling', visitStartsAt: null, visitEndsAt: null });
      await this.steps.log(job, {
        actor: party,
        actorId: userId,
        type: job.status === 'visit_booked' ? 'visit_rescheduled' : 'visit_proposed',
        data: { visitId: visit.id, startsAt: visit.startsAt, endsAt: visit.endsAt },
      });
      return visit;
    });
  }

  async accept(userId: string, jobId: string, visitId: string): Promise<Job> {
    const { db, visits, clock } = this.ctx;
    return db.transaction(async () => {
      const { job, party } = await this.steps.lockFor(userId, jobId, 'customer', 'provider');
      this.steps.expect(job, 'scheduling');
      const visit = await visits.lock(visitId);
      if (visit?.jobId !== jobId) throw new NotFoundError('Visit');
      if (visit.status !== 'pending') throw visitNotOpen();
      if (visit.proposedBy === party) throw ownProposal();
      await visits.respond(visitId, 'accepted', clock.now());
      const booked = await this.steps.update(job, {
        status: 'visit_booked',
        visitStartsAt: visit.startsAt,
        visitEndsAt: visit.endsAt,
      });
      await this.steps.log(job, {
        actor: party,
        actorId: userId,
        type: 'visit_booked',
        data: { visitId, startsAt: visit.startsAt, endsAt: visit.endsAt },
      });
      return booked;
    });
  }

  // The artisan can't make the visit at all, so the customer gets everything back and can hire someone else.
  async decline(providerId: string, jobId: string, note: string | null): Promise<Job> {
    const { db, visits, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'scheduling', 'visit_booked');
      for (const visit of await visits.list(jobId)) {
        if (visit.status === 'pending') await visits.respond(visit.id, 'declined', clock.now());
      }
      const refunded = await this.steps.refundAll(job, `job:${job.id}:visit-declined`, 'Artisan declined');
      const closed = await this.steps.close(job, 'provider', 'visit_declined');
      await this.steps.log(closed, {
        actor: 'provider',
        actorId: providerId,
        type: 'visit_declined',
        data: { note, refundedKobo: refunded },
      });
      return closed;
    });
  }

  async checkIn(providerId: string, jobId: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'visit_booked');
      const visited = await this.steps.update(job, {
        status: 'visited',
        visitCheckedInAt: this.ctx.clock.now(),
      });
      await this.steps.log(job, { actor: 'provider', actorId: providerId, type: 'visit_checked_in' });
      return visited;
    });
  }

  // What the artisan found on site, with photos. They follow it with a revised quote or keep the first one.
  async report(
    providerId: string,
    jobId: string,
    input: { findings: string; extraMaterials: string | null; photos: string[] },
  ): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'visited');
      await this.steps.attach(job, providerId, input.photos, 'visit_photo');
      const updated = await this.steps.update(job, {
        visitFindings: input.findings,
        visitExtraMaterials: input.extraMaterials,
      });
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: 'visit_report',
        data: { photos: input.photos.length },
      });
      return updated;
    });
  }
}
