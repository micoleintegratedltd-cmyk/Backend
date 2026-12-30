import type { RequestHandler } from 'express';
import {
  canUseArea,
  ForbiddenError,
  PROVIDER_ROLES,
  UnauthorizedError,
  type AdminArea,
  type Role,
} from '../../../shared/kernel/index.js';
import type { SessionService } from '../application/session-service.js';
import { accountRestricted } from '../domain/errors.js';

export interface AuthGuards {
  authenticate: RequestHandler;
  optionalAuth: RequestHandler;
  requireRole(...roles: Role[]): RequestHandler;
  // An admin whose admin roles cover this part of the admin side. Without an area, any admin.
  requireAdmin(area?: AdminArea): RequestHandler;
  // An artisan, a sole business or an agency.
  requireProvider: RequestHandler;
  // Refuses read-only accounts: posting, quoting, starting chats and taking new work.
  unrestricted: RequestHandler;
}

const bearer = (header: string | undefined): string | null => {
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
};

// Express middleware that works out who is calling from the bearer token and checks they are using the right
// role.
export function createAuthGuards(sessions: SessionService): AuthGuards {
  const authenticate: RequestHandler = async (req, _res, next) => {
    const token = bearer(req.header('authorization'));
    const auth = token ? await sessions.authenticate(token) : null;
    if (!auth) throw new UnauthorizedError();
    req.auth = auth;
    next();
  };

  const optionalAuth: RequestHandler = async (req, _res, next) => {
    const token = bearer(req.header('authorization'));
    const auth = token ? await sessions.authenticate(token) : null;
    if (auth) req.auth = auth;
    next();
  };

  const requireRole =
    (...roles: Role[]): RequestHandler =>
    (req, _res, next) => {
      if (!req.auth) throw new UnauthorizedError();
      if (!req.auth.role || !roles.includes(req.auth.role)) {
        throw new ForbiddenError('role_required', `Switch to a ${roles.join(' or ')} account to do this.`);
      }
      next();
    };

  const requireAdmin =
    (area?: AdminArea): RequestHandler =>
    (req, _res, next) => {
      if (!req.auth) throw new UnauthorizedError();
      if (req.auth.role !== 'admin') {
        throw new ForbiddenError('role_required', 'Switch to your admin account to do this.');
      }
      if (area && !canUseArea(req.auth.adminRoles, area)) {
        throw new ForbiddenError(
          'admin_role_required',
          'Your admin role does not cover this. Ask a super admin for access.',
        );
      }
      next();
    };

  const requireProvider: RequestHandler = (req, _res, next) => {
    if (!req.auth) throw new UnauthorizedError();
    if (!(PROVIDER_ROLES as readonly (Role | null)[]).includes(req.auth.role)) {
      throw new ForbiddenError('role_required', 'Switch to your artisan or business account to do this.');
    }
    next();
  };

  const unrestricted: RequestHandler = (req, _res, next) => {
    if (!req.auth) throw new UnauthorizedError();
    if (req.auth.restricted) throw accountRestricted();
    next();
  };

  return { authenticate, optionalAuth, requireRole, requireAdmin, requireProvider, unrestricted };
}
