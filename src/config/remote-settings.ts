import { readFileSync } from 'node:fs';

const TIMEOUT_MS = 10_000;

// On the VPS, settings and secrets come from the AskMico secrets Worker at startup and are held in memory
// only. The one thing on disk is the boot token. The Worker accepts it only from the server's IP, and it
// stops working as soon as it is changed in Secrets Store.
export async function loadRemoteSettings(
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  const url = env['SECRETS_URL'];
  if (!url) return 0;
  const file = env['SECRETS_TOKEN_FILE'];
  const token = (file ? readFileSync(file, 'utf8') : (env['SECRETS_TOKEN'] ?? '')).trim();
  delete env['SECRETS_TOKEN'];
  if (!token) throw new Error('SECRETS_URL is set but there is no boot token.');

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The secrets Worker refused the boot token (${response.status}).`);
  const settings: unknown = await response.json();
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('The secrets Worker sent something other than a settings object.');
  }
  let count = 0;
  for (const [name, value] of Object.entries(settings)) {
    if (typeof value !== 'string') continue;
    env[name] = value;
    count += 1;
  }
  return count;
}
