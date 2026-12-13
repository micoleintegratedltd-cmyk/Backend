import { renderEmail, type MailMessage } from '../../../shared/mail/index.js';

const message = (
  to: string,
  subject: string,
  heading: string,
  lines: string[],
  tag: string,
  action?: { label: string; url: string },
): MailMessage => ({
  to,
  subject,
  text: [heading, '', ...lines, ...(action ? ['', `${action.label}: ${action.url}`] : [])].join('\n'),
  html: renderEmail(heading, lines, action),
  tag,
});

export const verificationCodeEmail = (to: string, name: string, code: string) =>
  message(
    to,
    `${code} is your AskMico code`,
    'Check your email',
    [
      `Hi ${name}, use this code to verify your email: ${code}`,
      'The code expires in 10 minutes. If you did not sign up for AskMico, you can ignore this email.',
    ],
    'verification',
  );

export const passwordSetupCodeEmail = (to: string, name: string, code: string) =>
  message(
    to,
    `${code} is your AskMico code`,
    'Set a password',
    [
      `Hi ${name}, use this code to add a password to your AskMico account: ${code}`,
      'The code expires in 10 minutes. If you did not ask for this, someone may be using your account: sign out of all devices and contact support.',
    ],
    'password_setup',
  );

export const passwordResetEmail = (to: string, name: string, url: string) =>
  message(
    to,
    'Reset your AskMico password',
    'Reset your password',
    [
      `Hi ${name}, we got a request to reset your password.`,
      'The link works once and only for 30 minutes. If you did not ask for this, you can ignore this email.',
    ],
    'password_reset',
    { label: 'Create a new password', url },
  );

export const passwordChangedEmail = (to: string, name: string) =>
  message(
    to,
    'Your AskMico password was changed',
    'Password updated',
    [
      `Hi ${name}, your password was just changed and other devices were signed out.`,
      'If this was not you, contact support straight away.',
    ],
    'security',
  );

export const loginAlertEmail = (to: string, name: string, device: string, at: Date) =>
  message(
    to,
    'New sign-in to your AskMico account',
    'New sign-in',
    [
      `Hi ${name}, your account was signed in on a new device: ${device}.`,
      `Time: ${at.toUTCString()}.`,
      'If this was not you, change your password and contact support.',
    ],
    'security',
  );

export const supportRequestEmail = (
  to: string,
  reference: string,
  topic: string,
  from: string,
  body: string,
) => ({
  ...message(
    to,
    `[Support ${reference}] ${topic.replaceAll('_', ' ')}`,
    'New support request',
    [`Reference: ${reference}`, `From: ${from}`, `Topic: ${topic.replaceAll('_', ' ')}`, body],
    'support',
  ),
  replyTo: from,
});
