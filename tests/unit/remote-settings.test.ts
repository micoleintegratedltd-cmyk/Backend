import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadRemoteSettings } from '../../src/config/remote-settings.js';

const answer = (status: number, body: unknown) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('loading settings from the secrets Worker', () => {
  it('does nothing when no Worker is set', async () => {
    const fetchFn = answer(200, {});
    expect(await loadRemoteSettings({}, fetchFn)).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('sends the token from the file and puts the settings in memory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'boot-'));
    writeFileSync(join(dir, 'token'), 'abc123\n');
    const env: NodeJS.ProcessEnv = {
      SECRETS_URL: 'https://secrets.test/boot',
      SECRETS_TOKEN_FILE: join(dir, 'token'),
    };
    const fetchFn = answer(200, { DATABASE_URL: 'postgresql://x', PORT: '8080', ignored: 5 });

    expect(await loadRemoteSettings(env, fetchFn)).toBe(2);
    expect(env).toMatchObject({ DATABASE_URL: 'postgresql://x', PORT: '8080' });
    expect(env).not.toHaveProperty('ignored');
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://secrets.test/boot');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer abc123');
  });

  it('drops a token given in the environment once it has been read', async () => {
    const env: NodeJS.ProcessEnv = { SECRETS_URL: 'https://secrets.test/boot', SECRETS_TOKEN: 'abc123' };
    await loadRemoteSettings(env, answer(200, { A: 'b' }));
    expect(env).not.toHaveProperty('SECRETS_TOKEN');
  });

  it('stops the start when the token is missing or refused', async () => {
    await expect(
      loadRemoteSettings({ SECRETS_URL: 'https://secrets.test/boot' }, answer(200, {})),
    ).rejects.toThrow('no boot token');
    await expect(
      loadRemoteSettings({ SECRETS_URL: 'https://secrets.test/boot', SECRETS_TOKEN: 'old' }, answer(401, {})),
    ).rejects.toThrow('refused the boot token (401)');
  });
});
