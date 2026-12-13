import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import express, { type Express } from 'express';

// When API_RECORD_DIR is set, every request the tests make is written down with its response, so the API
// documentation can show real success and failure examples (npm run docs:api). Otherwise it does nothing.
export function recordApi(app: Express): Express {
  const dir = process.env['API_RECORD_DIR'];
  if (!dir) return app;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${process.pid}.jsonl`);

  const recorder = express();
  recorder.use((req, res, next) => {
    let body: unknown = undefined;
    const send = res.send.bind(res);
    res.send = (sent?: unknown) => {
      body = readJson(sent);
      return send(sent);
    };
    // Written once the response is done, so answers with no body (204) are kept too. By then the app has
    // parsed the request body onto req.body.
    res.on('finish', () => {
      const url = new URL(req.originalUrl, 'http://local');
      appendFileSync(
        file,
        `${JSON.stringify({
          method: req.method,
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          status: res.statusCode,
          request: req.body as unknown,
          response: body,
        })}\n`,
      );
    });
    next();
  });
  recorder.use(app);
  return recorder;
}

function readJson(body: unknown): unknown {
  if (typeof body !== 'string' || body.length > 200_000) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
