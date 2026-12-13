import { ForbiddenError } from '../../../shared/kernel/index.js';

export const cannotMessage = () =>
  new ForbiddenError('cannot_message', 'You can message an artisan once your project has been sent to them.');

export const conversationClosed = () =>
  new ForbiddenError(
    'conversation_closed',
    'This conversation is closed because the request was withdrawn or declined.',
  );
