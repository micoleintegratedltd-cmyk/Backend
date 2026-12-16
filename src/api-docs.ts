import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Router } from 'express';
import { ServiceUnavailableError } from './shared/kernel/index.js';

// Written by npm run build (scripts/api-docs). This path works from src/ in development and from dist/ in
// production.
const DOCS_FILE = join(import.meta.dirname, '../dist/api-docs.json');

// /docs: the OpenAPI description of every endpoint, to import into Postman, Apidog or Swagger UI.
export function apiDocsRoutes(): Router {
  const router = Router();
  let docs: Buffer | null = null;

  router.get('/', (_req, res) => {
    if (!docs && !existsSync(DOCS_FILE)) {
      throw new ServiceUnavailableError(
        'docs_not_built',
        'The API reference is not built yet. Run npm run build.',
      );
    }
    docs ??= readFileSync(DOCS_FILE);
    res.set('Cache-Control', 'public, max-age=300').type('application/json').send(docs);
  });

  return router;
}
