import { ServiceUnavailableError } from '../kernel/index.js';

// A code is something the person must receive to carry on; a notice is a heads-up they also get another way.
export type SmsKind = 'code' | 'notice';

export interface SmsMessage {
  to: string;
  body: string;
  userId: string;
  kind: SmsKind;
}

// The interface for sending SMS. `to` is an E.164 number.
export interface SmsSender {
  send(message: SmsMessage): Promise<void>;
}

// Thrown when the SMS provider won't take a message, so the caller can undo the code it just made.
export const smsUnavailable = () =>
  new ServiceUnavailableError(
    'sms_unavailable',
    "We couldn't send the text message right now. Try again in a few minutes.",
  );

// Texts one-time codes. Some providers, like Twilio Verify, make and check the code themselves: then check()
// gives their answer. Others text the code we made, and check() returns null so we check our own copy.
export interface CodeTexter {
  send(input: { to: string; userId: string; code: string; body: string }): Promise<void>;
  check(to: string, code: string): Promise<boolean | null>;
}

// Texts the code we made through an ordinary SMS sender.
export class TextedCodes implements CodeTexter {
  constructor(private readonly sms: SmsSender) {}

  send(input: { to: string; userId: string; code: string; body: string }): Promise<void> {
    return this.sms.send({ to: input.to, body: input.body, userId: input.userId, kind: 'code' });
  }

  check(): Promise<null> {
    return Promise.resolve(null);
  }
}

// Used when there's no number to send ordinary texts from: notices are skipped, the person gets them in the
// app and by email anyway.
export class NoNoticeSms implements SmsSender {
  send(): Promise<void> {
    return Promise.resolve();
  }
}
