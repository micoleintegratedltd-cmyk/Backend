import type { Clock } from '../../../shared/kernel/index.js';
import type { Case, CaseActor } from '../domain/case.js';
import type { CaseRepository } from '../domain/repositories.js';

// Adds an entry to the case's timeline.
export function logCase(
  deps: { cases: CaseRepository; clock: Clock },
  item: Case,
  actor: CaseActor,
  actorId: string | null,
  type: string,
  note: string | null,
): Promise<void> {
  return deps.cases.addEvent({ caseId: item.id, actor, actorId, type, note, createdAt: deps.clock.now() });
}
