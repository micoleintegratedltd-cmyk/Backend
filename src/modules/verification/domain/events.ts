declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something happened on a verification case that the provider or the officer should hear about.
    'verification.activity': {
      caseId: string;
      subjectId: string;
      officerId: string | null;
      type:
        | 'documents_need_replacing'
        | 'officer_assigned'
        | 'visit_planned'
        | 'visit_confirmed'
        | 'visit_change_requested'
        | 'rework_requested'
        | 'decided';
      decision?: 'approved' | 'rejected' | 'review_required';
      note?: string | null;
    };
  }
}

export {};
