export interface SmsMessage {
  to: string;
  body: string;
}

// The interface for sending SMS. `to` is an E.164 number.
export interface SmsSender {
  send(message: SmsMessage): Promise<void>;
}
