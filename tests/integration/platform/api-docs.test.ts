import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';

describe('api reference', () => {
  let h: Harness;

  // Builds the reference the same way npm run build does, so a route the builder can't read fails here.
  beforeAll(() => {
    execFileSync('npx', ['tsx', 'scripts/api-docs/build.ts'], { stdio: 'pipe' });
    h = createHarness();
  }, 120_000);
  afterAll(() => h.close());

  it('serves the OpenAPI description of every endpoint, without signing in', async () => {
    const res = await h.http.get('/api/v1/docs').expect(200);
    expect(res.headers['content-type']).toContain('application/json');
    const docs = res.body as { openapi: string; paths: Record<string, Record<string, unknown>> };
    expect(docs.openapi).toBe('3.1.0');
    expect(Object.keys(docs.paths)).toEqual(
      expect.arrayContaining([
        '/health',
        '/api/v1/config',
        '/api/v1/auth/login',
        '/api/v1/jobs/{id}',
        '/api/v1/admin/users/{id}/suspend',
        '/api/v1/admin/payments/payouts/{id}/retry',
      ]),
    );
    expect(Object.keys(docs.paths)).not.toContain('/api/v1/admin/payments/escrow-account');
    expect(docs.paths['/api/v1/admin/users/{id}/suspend']).toMatchObject({
      post: {
        security: [{ bearerAuth: [] }],
        requestBody: { content: { 'application/json': { schema: { $ref: expect.any(String) } } } },
        responses: { '200': { content: { 'application/json': { schema: { type: 'object' } } } } },
      },
    });
  });
});
