import cors from 'cors';
import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Container } from './container.js';
import { errorHandler, notFoundHandler } from './shared/http/middleware/error-handler.js';
import { requestContext } from './shared/http/middleware/request-context.js';

const DEFAULT_BODY_LIMIT = '100kb';

// Builds the Express app from a container that already has everything wired up.
export function createApp(container: Container): Express {
  const { config, logger, db } = container;
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(requestContext);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).id,
      autoLogging: { ignore: (req) => req.url === '/health' },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins,
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'Retry-After'],
    }),
  );

  app.get('/health', async (_req, res) => {
    const database = await db.ping();
    res.status(database ? 200 : 503).json({ status: database ? 'ok' : 'degraded', database });
  });

  const api: Router = express.Router();
  for (const mount of container.routes) {
    const json = express.json({
      limit: mount.bodyLimit ?? DEFAULT_BODY_LIMIT,
      verify: mount.keepRawBody
        ? (req, _res, buf) => {
            (req as express.Request).rawBody = Buffer.from(buf);
          }
        : undefined,
    });
    api.use(mount.path, json, mount.router);
  }
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
