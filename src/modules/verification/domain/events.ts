import type { Decision, SubjectType } from './case.js';

declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something happened on a verification case that the provider or the officer should hear about.
    'verification.activity': {
      caseId: string;
      subjectId: string;
      subjectType: SubjectType;
      officerId: string | null;
      type:
        | 'documents_need_replacing'
        | 'officer_assigned'
        | 'visit_planned'
        | 'visit_confirmed'
        | 'visit_change_requested'
        | 'rework_requested'
        | 'rework_expired'
        | 'decided';
      decision?: Decision;
      note?: string | null;
    };
  }
}

export {};
