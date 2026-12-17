import type { PushMessage } from '../domain/push.js';

// 'invalid_token' means the device can't get pushes any more and should be forgotten.
export type PushResult = 'sent' | 'invalid_token';

export interface PushSender {
  send(token: string, message: PushMessage): Promise<PushResult>;
}
