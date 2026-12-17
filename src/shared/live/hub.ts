import { WebSocket } from 'ws';

// A message the server sends down a live connection.
export interface LiveFrame {
  type: string;
  data?: unknown;
}

// The live connections open on this server, grouped by user. A user can be connected from several devices.
export class LiveHub {
  private readonly sockets = new Map<string, Set<WebSocket>>();

  // Adds the connection and returns how many the user now has here.
  add(userId: string, socket: WebSocket): number {
    const set = this.sockets.get(userId) ?? new Set<WebSocket>();
    set.add(socket);
    this.sockets.set(userId, set);
    return set.size;
  }

  remove(userId: string, socket: WebSocket): void {
    const set = this.sockets.get(userId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) this.sockets.delete(userId);
  }

  // The users from the list who have a connection open on this server.
  connected(userIds: string[]): string[] {
    return [...new Set(userIds)].filter((userId) => this.sockets.has(userId));
  }

  send(userId: string, frame: LiveFrame): void {
    for (const socket of this.sockets.get(userId) ?? []) sendFrame(socket, frame);
  }

  sendAll(frame: LiveFrame): void {
    for (const set of this.sockets.values()) for (const socket of set) sendFrame(socket, frame);
  }
}

export function sendFrame(socket: WebSocket, frame: LiveFrame): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
}
