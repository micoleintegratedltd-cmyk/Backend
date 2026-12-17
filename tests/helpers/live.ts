import { WebSocket } from 'ws';

export interface Frame {
  type: string;
  data?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

// A live connection the way an app holds one: frames are queued as they arrive and tests take them in order.
export interface LiveClient {
  socket: WebSocket;
  // The frame the server sent after the token was accepted, with the unread counts.
  ready: Frame | null;
  send(frame: Record<string, unknown>): void;
  // The next frame of this type that hasn't been taken yet, waiting for it if needed.
  next(type: string, timeoutMs?: number): Promise<Frame>;
  // Fails if a frame of this type arrives within the wait.
  none(type: string, waitMs?: number): Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
  close(): void;
}

export async function connectLive(
  url: string,
  token: string | null,
  headers: Record<string, string> = {},
): Promise<LiveClient> {
  const socket = new WebSocket(url, { headers });
  const frames: Frame[] = [];
  const waiters: { type: string; resolve: (frame: Frame) => void }[] = [];
  socket.on('message', (raw) => {
    const frame = JSON.parse((raw as Buffer).toString('utf8')) as Frame;
    const waiter = waiters.findIndex((w) => w.type === frame.type);
    if (waiter >= 0) waiters.splice(waiter, 1)[0]!.resolve(frame);
    else frames.push(frame);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.on('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
    socket.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });

  const client: LiveClient = {
    socket,
    ready: null,
    send: (frame) => socket.send(JSON.stringify(frame)),
    next: (type, timeoutMs = 3000) => {
      const queued = frames.findIndex((frame) => frame.type === type);
      if (queued >= 0) return Promise.resolve(frames.splice(queued, 1)[0]!);
      return new Promise<Frame>((resolve, reject) => {
        const waiter = { type, resolve: (frame: Frame) => (clearTimeout(timer), resolve(frame)) };
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(waiter), 1);
          reject(new Error(`No "${type}" frame within ${timeoutMs}ms. Got: ${JSON.stringify(frames)}`));
        }, timeoutMs);
        waiters.push(waiter);
      });
    },
    none: async (type, waitMs = 300) => {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      const found = frames.find((frame) => frame.type === type);
      if (found) throw new Error(`Unexpected "${type}" frame: ${JSON.stringify(found)}`);
    },
    closed,
    close: () => socket.close(),
  };
  if (token) {
    client.send({ type: 'auth', token });
    client.ready = await client.next('ready');
  }
  return client;
}
