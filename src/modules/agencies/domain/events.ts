declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something happened in an agency that the owner or a member of staff should hear about.
    'agencies.activity': {
      agencyId: string;
      // Null for a note about the books in general.
      jobId: string | null;
      // The staff member's own account, when the news is for them or about them.
      staffUserId: string | null;
      staffName: string;
      type:
        | 'assigned'
        | 'declined'
        | 'expired'
        | 'work_submitted'
        | 'work_returned'
        | 'work_approved'
        | 'problem_reported'
        | 'finance_note'
        | 'invite_declined';
      note?: string | null;
    };
  }
}

export {};
