import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, TooManyRequestsError } from '../../kernel/errors.js';
import type { Logger } from '../logger.js';

interface ProblemBody {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  requestId: string;
  errors?: { path?: string; message: string }[];
}

const problem = (status: number, code: string, detail: string, requestId: string): ProblemBody => ({
  type: `https://askmico.com/problems/${code}`,
  title: code.replaceAll('_', ' '),
  status,
  code,
  detail,
  requestId,
});

// Answers any route we don't have with a 404 problem document.
export const notFoundHandler: RequestHandler = (req, res) => {
  res
    .status(404)
    .type('application/problem+json')
    .json(problem(404, 'route_not_found', `No route for ${req.method} ${req.path}.`, req.id));
};

// Turns thrown errors into RFC 9457 problem documents without exposing anything internal.
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, _next) => {
    let body: ProblemBody;

    if (error instanceof AppError) {
      body = problem(error.status, error.code, error.message, req.id);
      if (error.details) body.errors = error.details;
      if (error instanceof TooManyRequestsError && error.retryAfterSeconds) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
    } else if (error instanceof ZodError) {
      body = problem(422, 'validation_failed', 'Some fields are invalid.', req.id);
      body.errors = error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
    } else if (isBodyParserError(error)) {
      const status = error.status === 413 ? 413 : 400;
      const code = status === 413 ? 'payload_too_large' : 'malformed_body';
      body = problem(
        status,
        code,
        status === 413 ? 'The request body is too large.' : 'The request body is not valid JSON.',
        req.id,
      );
    } else {
      logger.error({ err: error, requestId: req.id }, 'unhandled error');
      body = problem(500, 'internal_error', 'Something went wrong on our side.', req.id);
    }

    res.status(body.status).type('application/problem+json').json(body);
  };
}

function isBodyParserError(error: unknown): error is { status: number; type: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    'status' in error &&
    typeof (error as { type: unknown }).type === 'string' &&
    (error as { type: string }).type.startsWith('entity.')
  );
}
