import type { EventBus } from '../../../shared/events/index.js';
import { isProviderRole } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { Draft } from '../domain/notification.js';
import type { Notifier } from './notifier.js';

const WHAT_WAS_REMOVED: Record<string, string> = {
  message: 'a message you sent',
  review: 'a review you wrote',
  product_review: 'a review you wrote',
  store_review: 'a review you wrote',
  business_service: 'one of your services',
  product: 'one of your products',
};

// Tells people about trust and safety decisions: super admins when a case is escalated, and owners when their
// content is removed or their account is made read-only. The team's findings are never sent.
export function subscribeTrustNotices(deps: {
  events: EventBus;
  notifier: Notifier;
  identity: Pick<IdentityApi, 'getUser' | 'listUsers'>;
}): void {
  const { events, notifier, identity } = deps;
  const asOf = async (userId: string): Promise<Draft['as']> => {
    const user = await identity.getUser(userId);
    return user?.roles.some(isProviderRole) ? 'provider' : 'customer';
  };

  events.subscribe('trust.case_escalated', (event) =>
    notifier.later(async () => {
      const superAdmins = await identity.listUsers({ adminRole: 'super_admin', limit: 50 });
      return superAdmins
        .filter((admin) => admin.id !== event.adminId)
        .map((admin) => ({
          userId: admin.id,
          as: 'provider' as const,
          type: 'trust_case_escalated',
          title: 'Trust case escalated',
          body: `${event.reference} needs a super admin. Open the trust and safety queue.`,
          data: { caseId: event.caseId },
          channels: [],
        }));
    }),
  );

  events.subscribe('trust.content_removed', (event) =>
    notifier.later(async () => [
      {
        userId: event.ownerId,
        as: await asOf(event.ownerId),
        type: 'content_removed',
        title: 'We removed something you posted',
        body: `After a report, we removed ${WHAT_WAS_REMOVED[event.targetType] ?? 'something you posted'} because it breaks AskMico rules.`,
        data: { targetType: event.targetType },
        channels: ['email'],
      },
    ]),
  );

  events.subscribe('trust.accounts_restricted', (event) =>
    notifier.later(async () =>
      Promise.all(
        event.userIds.map(async (userId) => ({
          userId,
          as: await asOf(userId),
          type: 'account_restricted',
          title: 'Your account is read-only',
          body: 'After a trust and safety review, you can sign in, see your work and be paid, but not post, quote or start chats. Contact support if you think this is a mistake.',
          data: {},
          channels: ['email' as const],
        })),
      ),
    ),
  );
}
