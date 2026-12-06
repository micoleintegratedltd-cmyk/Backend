export interface SmsMessage {
  to: string;
  body: string;
}

/** Outbound SMS port. `to` is an E.164 number. */
export interface SmsSender {
  send(message: SmsMessage): Promise<void>;
}
