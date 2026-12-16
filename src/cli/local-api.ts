import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import type { Container } from '../container.js';

export type ApiCall = (
  method: string,
  path: string,
  body?: unknown,
  token?: string,
) => Promise<Record<string, unknown>>;

// Runs the app on a free local port so the tools can use the real endpoints, exactly as the apps do.
export async function startLocalApi(container: Container): Promise<{ call: ApiCall; close: () => void }> {
  const server = createApp(container).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

  const call: ApiCall = async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: Record<string, unknown> };
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${JSON.stringify(json)}`);
    return json.data ?? {};
  };

  return { call, close: () => server.close() };
}
