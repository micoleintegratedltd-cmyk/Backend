import { JWT } from 'google-auth-library';
import { ServiceUnavailableError } from '../../../shared/kernel/index.js';
import type { PushResult, PushSender } from '../application/ports.js';
import type { PushMessage } from '../domain/push.js';

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

type Fetch = typeof fetch;

// Sends push notifications through Firebase Cloud Messaging's HTTP v1 API, signed in with the project's
// service account. Tests can pass their own fetch and access token.
export class FcmPushSender implements PushSender {
  private readonly fetch: Fetch;
  private readonly accessToken: () => Promise<string>;

  constructor(
    private readonly config: FcmConfig,
    options: { fetch?: Fetch; accessToken?: () => Promise<string> } = {},
  ) {
    this.fetch = options.fetch ?? fetch;
    const auth = new JWT({
      email: config.clientEmail,
      key: config.privateKey,
      scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
    });
    this.accessToken =
      options.accessToken ??
      (async () => {
        const { token } = await auth.getAccessToken();
        if (!token) throw new ServiceUnavailableError('push_unavailable', 'Firebase gave no access token.');
        return token;
      });
  }

  async send(token: string, message: PushMessage): Promise<PushResult> {
    const response = await this.fetch(
      `https://fcm.googleapis.com/v1/projects/${this.config.projectId}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await this.accessToken()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: toFcmMessage(token, message) }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (response.ok) return 'sent';
    const body = (await response.json().catch(() => null)) as FcmError | null;
    const errorCode =
      body?.error?.details?.find((detail) => detail.errorCode)?.errorCode ?? body?.error?.status ?? '';
    // The app was removed, the token expired, or it was never a real token.
    if (response.status === 404 || errorCode === 'UNREGISTERED' || errorCode === 'INVALID_ARGUMENT') {
      return 'invalid_token';
    }
    throw new ServiceUnavailableError(
      'push_unavailable',
      `Firebase answered ${response.status}${errorCode ? ` (${errorCode})` : ''}.`,
    );
  }
}

interface FcmError {
  error?: { status?: string; details?: { errorCode?: string }[] };
}

function toFcmMessage(token: string, message: PushMessage) {
  return {
    token,
    notification: { title: message.title, body: message.body },
    data: message.data,
    android: { priority: 'high', notification: { tag: message.group } },
    apns: { payload: { aps: { sound: 'default', 'thread-id': message.group } } },
  };
}
