import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../helpers/harness.js';

describe('platform http kernel', () => {
  let harness: Harness;

  beforeAll(() => {
    harness = createHarness();
  });

  afterAll(() => harness.close());

  it('reports a healthy database', async () => {
    const res = await harness.http.get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', database: true });
  });

  it('answers unknown routes with a problem document and a request id', async () => {
    const res = await harness.http.get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ code: 'route_not_found', status: 404 });
    expect(res.headers['x-request-id']).toBe(res.body.requestId);
  });

  it('echoes a well-formed incoming request id', async () => {
    const res = await harness.http.get('/health').set('X-Request-Id', 'abc12345-test');
    expect(res.headers['x-request-id']).toBe('abc12345-test');
  });

  it('rejects malformed JSON bodies with 400', async () => {
    const res = await harness.http
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('malformed_body');
  });

  it('sets security headers', async () => {
    const res = await harness.http.get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
