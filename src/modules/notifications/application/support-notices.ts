import type { EventBus } from '../../../shared/events/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { Notifier } from './notifier.js';

// Tells the super admins when a support ticket is escalated.
export function subscribeSupportNotices(deps: {
  events: EventBus;
  notifier: Notifier;
  identity: Pick<IdentityApi, 'listUsers'>;
}): void {
  const { events, notifier, identity } = deps;
  events.subscribe('messaging.ticket_escalated', (event) =>
    notifier.later(async () => {
      const superAdmins = await identity.listUsers({ adminRole: 'super_admin', limit: 50 });
      return superAdmins
        .filter((admin) => admin.id !== event.adminId)
        .map((admin) => ({
          userId: admin.id,
          as: 'provider' as const,
          type: 'support_ticket_escalated',
          title: 'Support ticket escalated',
          body: `${event.reference} · ${event.subject} needs a super admin.`,
          data: { ticketId: event.ticketId },
          channels: [],
        }));
    }),
  );
}
