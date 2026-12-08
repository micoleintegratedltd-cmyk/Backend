import type { Request } from 'express';
import { UnauthorizedError, type AuthContext } from '../kernel/index.js';

// Who is calling a protected route.
export function currentAuth(req: Request): AuthContext {
  if (!req.auth) throw new UnauthorizedError();
  return req.auth;
}
