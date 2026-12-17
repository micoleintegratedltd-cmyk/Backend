import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type { Logger } from '../http/logger.js';
import { AppError, type AuthContext } from '../kernel/index.js';
import { sendFrame } from './hub.js';
import type { Live } from './live.js';

export const LIVE_PATH = '/api/v1/live';

// Close codes the apps can act on.
export const LIVE_CLOSE = {
  sessionEnded: 4001,
  authTimeout: 4008,
  tooManyConnections: 4029,
} as const;

export interface LiveServerOptions {
  // How long a new connection has to send its access token.
  authTimeoutMs: number;
  // How often each session is checked again, so logging out or being suspended closes the socket.
  recheckMs: number;
  // How often the server pings; a connection that misses a ping is dropped.
  heartbeatMs: number;
  maxConnectionsPerUser: number;
}

const DEFAULTS: LiveServerOptions = {
  authTimeoutMs: 10_000,
  recheckMs: 60_000,
  heartbeatMs: 30_000,
  maxConnectionsPerUser: 10,
};

// Up to this many frames from an app in each window; the rest are turned away.
const FRAME_LIMIT = 30;
const FRAME_WINDOW_MS = 10_000;

interface Connection {
  userId: string | null;
  token: string | null;
  alive: boolean;
  authTimer: NodeJS.Timeout | null;
  frames: number;
  windowStart: number;
}

export interface LiveServerDeps {
  live: Live;
  authenticate(accessToken: string): Promise<AuthContext | null>;
  // Browsers send their origin; apps don't. A browser origin must be one the API allows.
  allowedOrigins: string[];
  logger: Logger;
}

// The live connection the apps keep open at /api/v1/live. The first frame must be
// {"type":"auth","token":"<accessToken>"}; the token never goes in the URL, so it stays out of logs. The app
// sends a new auth frame after refreshing its token. Messages are still sent through the normal API.
export function attachLiveServer(
  server: Server,
  deps: LiveServerDeps,
  options: Partial<LiveServerOptions> = {},
): { close(): Promise<void> } {
  const settings = { ...DEFAULTS, ...options };
  const { live, logger } = deps;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const connections = new Map<WebSocket, Connection>();

  const refuse = (socket: Duplex, status: string) => {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  };

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(req.url ?? '/', 'http://local').pathname;
    if (path !== LIVE_PATH) return refuse(socket, '404 Not Found');
    const origin = req.headers.origin;
    if (origin && !deps.allowedOrigins.includes(origin)) return refuse(socket, '403 Forbidden');
    wss.handleUpgrade(req, socket, head, (ws) => open(ws));
  };
  server.on('upgrade', onUpgrade);

  const endSession = (ws: WebSocket, reason: string) => ws.close(LIVE_CLOSE.sessionEnded, reason);

  function open(ws: WebSocket): void {
    const connection: Connection = {
      userId: null,
      token: null,
      alive: true,
      authTimer: setTimeout(
        () => ws.close(LIVE_CLOSE.authTimeout, 'Send your access token first.'),
        settings.authTimeoutMs,
      ),
      frames: 0,
      windowStart: Date.now(),
    };
    connections.set(ws, connection);
    ws.on('pong', () => {
      connection.alive = true;
    });
    ws.on('message', (raw) => void receive(ws, connection, raw));
    ws.on('close', () => {
      if (connection.authTimer) clearTimeout(connection.authTimer);
      if (connection.userId) live.hub.remove(connection.userId, ws);
      connections.delete(ws);
    });
    ws.on('error', (err) => logger.debug({ err }, 'live socket error'));
  }

  async function receive(ws: WebSocket, connection: Connection, raw: RawData): Promise<void> {
    const now = Date.now();
    if (now - connection.windowStart > FRAME_WINDOW_MS) {
      connection.windowStart = now;
      connection.frames = 0;
    }
    if (++connection.frames > FRAME_LIMIT) {
      return sendFrame(ws, problem('slow_down', 'Too many frames. Wait a moment.'));
    }
    let frame: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(textOf(raw));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      frame = parsed as Record<string, unknown>;
    } catch {
      return sendFrame(ws, problem('bad_frame', 'Frames must be JSON objects with a type.'));
    }

    if (frame['type'] === 'auth') return authenticate(ws, connection, frame['token']);
    if (!connection.userId) return endSession(ws, 'Send your access token first.');
    if (frame['type'] === 'ping') return sendFrame(ws, { type: 'pong' });

    const handler = typeof frame['type'] === 'string' ? live.clientHandler(frame['type']) : undefined;
    if (!handler) return sendFrame(ws, problem('unknown_type', 'This frame type is not supported.'));
    try {
      await handler(connection.userId, frame);
    } catch (err) {
      if (err instanceof AppError) return sendFrame(ws, problem(err.code, err.message));
      logger.error({ err, type: frame['type'] }, 'live frame failed');
      sendFrame(ws, problem('internal_error', 'Something went wrong.'));
    }
  }

  async function authenticate(ws: WebSocket, connection: Connection, token: unknown): Promise<void> {
    const auth = typeof token === 'string' && token ? await deps.authenticate(token) : null;
    if (!auth) return endSession(ws, 'Your session has ended. Log in again.');
    // A refreshed token must belong to the same person.
    if (connection.userId) {
      if (auth.userId !== connection.userId) return endSession(ws, 'That token is for someone else.');
      connection.token = token as string;
      return;
    }
    if (connection.authTimer) clearTimeout(connection.authTimer);
    connection.authTimer = null;
    if (live.hub.add(auth.userId, ws) > settings.maxConnectionsPerUser) {
      live.hub.remove(auth.userId, ws);
      return ws.close(LIVE_CLOSE.tooManyConnections, 'Too many open connections.');
    }
    connection.userId = auth.userId;
    connection.token = token as string;
    sendFrame(ws, { type: 'ready', data: { userId: auth.userId, unread: await live.unread(auth.userId) } });
  }

  const heartbeat = setInterval(() => {
    for (const [ws, connection] of connections) {
      if (!connection.alive) {
        ws.terminate();
        continue;
      }
      connection.alive = false;
      ws.ping();
    }
  }, settings.heartbeatMs);
  heartbeat.unref();

  const recheck = setInterval(() => {
    for (const [ws, connection] of connections) {
      if (!connection.token) continue;
      deps
        .authenticate(connection.token)
        .then((auth) => {
          if (auth?.userId !== connection.userId) endSession(ws, 'Your session has ended. Log in again.');
        })
        .catch((err: unknown) => logger.warn({ err }, 'live session check failed'));
    }
  }, settings.recheckMs);
  recheck.unref();

  return {
    close: async () => {
      clearInterval(heartbeat);
      clearInterval(recheck);
      server.off('upgrade', onUpgrade);
      for (const ws of connections.keys()) ws.close(1001, 'Server restarting. Connect again.');
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

const problem = (code: string, detail: string) => ({ type: 'error', data: { code, detail } });

const textOf = (raw: RawData): string =>
  (Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as ArrayBuffer)).toString('utf8');
