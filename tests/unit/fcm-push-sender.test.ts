import { describe, expect, it, vi } from 'vitest';
import { FcmPushSender } from '../../src/modules/notifications/index.js';

const message = {
  title: 'New message from Folake',
  body: 'Are you free on Friday?',
  data: { type: 'new_message', conversationId: 'c-1' },
  group: 'c-1',
};

const sender = (status: number, body: unknown = {}) => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const push = new FcmPushSender(
    {
      projectId: 'askmico-app',
      clientEmail: 'push@askmico-app.iam.gserviceaccount.com',
      privateKey: 'unused',
    },
    { fetch, accessToken: () => Promise.resolve('ya29.test') },
  );
  return { push, fetch };
};

const fcmError = (status: string, errorCode?: string) => ({
  error: {
    status,
    details: errorCode ? [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }] : [],
  },
});

describe('Firebase push sender', () => {
  it('sends one message to the project, signed in with the service account token', async () => {
    const { push, fetch } = sender(200, { name: 'projects/askmico-app/messages/1' });
    expect(await push.send('device-token', message)).toBe('sent');

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://fcm.googleapis.com/v1/projects/askmico-app/messages:send');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer ya29.test' });
    expect(JSON.parse(init.body as string)).toEqual({
      message: {
        token: 'device-token',
        notification: { title: 'New message from Folake', body: 'Are you free on Friday?' },
        data: { type: 'new_message', conversationId: 'c-1' },
        android: { priority: 'high', notification: { tag: 'c-1' } },
        apns: { payload: { aps: { sound: 'default', 'thread-id': 'c-1' } } },
      },
    });
  });

  it('reports tokens Firebase no longer knows, so they can be forgotten', async () => {
    expect(await sender(404, fcmError('NOT_FOUND', 'UNREGISTERED')).push.send('old', message)).toBe(
      'invalid_token',
    );
    expect(
      await sender(400, fcmError('INVALID_ARGUMENT', 'INVALID_ARGUMENT')).push.send('junk', message),
    ).toBe('invalid_token');
  });

  it('fails loudly for anything else, without dropping the token', async () => {
    await expect(sender(503, fcmError('UNAVAILABLE')).push.send('t', message)).rejects.toThrow(
      'Firebase answered 503 (UNAVAILABLE).',
    );
    await expect(sender(401, fcmError('UNAUTHENTICATED')).push.send('t', message)).rejects.toThrow(/401/);
  });
});
