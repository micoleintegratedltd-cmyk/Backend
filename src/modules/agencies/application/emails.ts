import { renderEmail, type MailMessage } from '../../../shared/mail/index.js';

export const staffInviteEmail = (
  to: string,
  name: string,
  agency: string,
  role: string,
  link: string,
): MailMessage => {
  const heading = `Join ${agency} on AskMico`;
  const lines = [
    `Hi ${name}, ${agency} has added you to its team on AskMico as ${role}.`,
    'Open the link from the AskMico account that uses this email address. The link works for 7 days.',
    'If you were not expecting this, you can ignore this email.',
  ];
  const action = { label: 'Accept the invite', url: link };
  return {
    to,
    subject: `${agency} invited you to its team on AskMico`,
    text: [heading, '', ...lines, '', `${action.label}: ${action.url}`].join('\n'),
    html: renderEmail(heading, lines, action),
    tag: 'agency_invite',
  };
};
