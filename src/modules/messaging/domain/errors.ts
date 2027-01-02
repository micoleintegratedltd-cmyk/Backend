import { ConflictError, ForbiddenError, DomainRuleError } from '../../../shared/kernel/index.js';

export const cannotMessage = () =>
  new ForbiddenError('cannot_message', 'You can message an artisan once your project has been sent to them.');

export const conversationClosed = () =>
  new ForbiddenError(
    'conversation_closed',
    'This conversation is closed because the request was withdrawn or declined.',
  );

export const notSupportAdmin = () =>
  new DomainRuleError('not_support_admin', 'Tickets can only be given to admins who work the support desk.');

export const ticketAlreadyEscalated = () =>
  new ConflictError('ticket_already_escalated', 'This ticket was already escalated.');

export const linkNotYours = () =>
  new DomainRuleError('link_not_yours', 'Pick one of your own bookings or orders.');
