import { renderEmail, type MailMessage } from '../../../shared/mail/index.js';

const message = (
  to: string,
  subject: string,
  heading: string,
  lines: string[],
  tag: string,
  url: string,
): MailMessage => ({
  to,
  subject,
  text: [heading, '', ...lines, '', `Open AskMico: ${url}`].join('\n'),
  html: renderEmail(heading, lines, { label: 'Open AskMico', url }),
  tag,
});

export const approvedEmail = (to: string, name: string, url: string) =>
  message(
    to,
    'You are verified on AskMico',
    'Your verified badge is live',
    [
      `Hi ${name}, our team has reviewed your documents and your profile is now verified.`,
      'Verified artisans get priority in client search results, escrow-backed payouts and protection in disputes.',
    ],
    'artisan_approved',
    url,
  );

export const rejectedEmail = (to: string, name: string, reason: string, url: string) =>
  message(
    to,
    'Your AskMico application needs changes',
    'We could not verify your application yet',
    [
      `Hi ${name}, our team reviewed your application and needs a few changes.`,
      `Reason: ${reason}`,
      'Update the details and submit again.',
    ],
    'artisan_rejected',
    url,
  );
