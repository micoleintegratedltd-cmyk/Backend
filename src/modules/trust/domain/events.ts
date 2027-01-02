declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // A trust and safety case needs a super admin.
    'trust.case_escalated': { caseId: string; reference: string; adminId: string };
    // AskMico removed a message, review or listing after a report.
    'trust.content_removed': { caseId: string; ownerId: string; targetType: string };
    // AskMico made these accounts read-only after a trust and safety review.
    'trust.accounts_restricted': { caseId: string; userIds: string[] };
  }
}

export {};
