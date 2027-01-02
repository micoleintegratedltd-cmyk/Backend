import { generateToken, hashToken } from '../../../shared/crypto/index.js';
import type { RequestMeta } from '../../../shared/http/request-meta.js';
import {
  addSeconds,
  ConflictError,
  newId,
  UnauthorizedError,
  type AuthContext,
  type Clock,
} from '../../../shared/kernel/index.js';
import type { SessionRecord, SessionRepository } from '../domain/repositories.js';
import type { Role } from '../domain/roles.js';
import type { ContactCrypto } from '../infrastructure/encrypted-contact.js';
import { IDENTITY_POLICY } from './policies.js';

export interface IssuedSession {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  activeRole: Role | null;
}

const ACCESS_PREFIX = 'amk_at';
const REFRESH_PREFIX = 'amk_rt';

// Creates, checks, refreshes and revokes session tokens. Only a SHA-256 hash of each token is stored.
export class SessionService {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly contact: ContactCrypto,
    private readonly clock: Clock,
  ) {}

  async issue(
    userId: string,
    activeRole: Role | null,
    meta: RequestMeta,
    familyId: string = newId(),
  ): Promise<IssuedSession> {
    const now = this.clock.now();
    const accessToken = generateToken(ACCESS_PREFIX);
    const refreshToken = generateToken(REFRESH_PREFIX);
    const accessExpiresAt = addSeconds(now, IDENTITY_POLICY.accessTokenTtl);
    const refreshExpiresAt = addSeconds(now, IDENTITY_POLICY.refreshTokenTtl);
    await this.sessions.create({
      id: newId(),
      userId,
      familyId,
      activeRole,
      accessTokenHash: hashToken(accessToken),
      refreshTokenHash: hashToken(refreshToken),
      accessExpiresAt,
      refreshExpiresAt,
      ip: meta.ip,
      userAgent: meta.userAgent,
      deviceHash: meta.deviceId ? this.contact.deviceHash(meta.deviceId) : null,
    });
    return {
      accessToken,
      accessTokenExpiresAt: accessExpiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
      activeRole,
    };
  }

  // Finds who an access token belongs to. Returns null if the token is unknown, expired, replaced or revoked.
  async authenticate(accessToken: string): Promise<AuthContext | null> {
    if (!accessToken.startsWith(`${ACCESS_PREFIX}_`)) return null;
    const session = await this.sessions.findByAccessHash(hashToken(accessToken));
    const now = this.clock.now();
    if (!session || !this.isLive(session, now) || session.accessExpiresAt <= now) return null;
    if (now.getTime() - session.lastUsedAt.getTime() > IDENTITY_POLICY.sessionTouchInterval * 1000) {
      await this.sessions.touch(session.id, now);
    }
    return {
      userId: session.userId,
      sessionId: session.id,
      familyId: session.familyId,
      role: session.activeRole,
      restricted: session.userRestricted,
      adminRoles: session.userAdminRoles,
    };
  }

  recentSignIns(userId: string, limit: number) {
    return this.sessions.recentSignIns(userId, limit);
  }

  sharedDevices(changedSince: Date, window: Date) {
    return this.sessions.sharedDevices(changedSince, window);
  }

  // Trades a refresh token for a new token pair. If someone reuses a refresh token that was already traded,
  // the whole chain is revoked, since that points to theft.
  async refresh(refreshToken: string, meta: RequestMeta): Promise<IssuedSession & { userId: string }> {
    const invalid = new UnauthorizedError('invalid_refresh_token', 'Your session has ended. Log in again.');
    if (!refreshToken.startsWith(`${REFRESH_PREFIX}_`)) throw invalid;
    const session = await this.sessions.findByRefreshHash(hashToken(refreshToken));
    const now = this.clock.now();
    if (!session || session.revokedAt || session.refreshExpiresAt <= now || session.userStatus !== 'active')
      throw invalid;

    if (session.rotatedAt || !(await this.sessions.markRotated(session.id, now))) {
      const rotatedAt = session.rotatedAt ?? now;
      if (now.getTime() - rotatedAt.getTime() <= IDENTITY_POLICY.refreshReuseGrace * 1000) {
        throw new ConflictError(
          'refresh_in_progress',
          'This session was just refreshed. Use the newest tokens.',
        );
      }
      await this.sessions.revokeFamily(session.familyId, 'refresh_token_reused', now);
      throw invalid;
    }
    const issued = await this.issue(session.userId, session.activeRole, meta, session.familyId);
    return { ...issued, userId: session.userId };
  }

  setActiveRole(sessionId: string, role: Role): Promise<void> {
    return this.sessions.setActiveRole(sessionId, role);
  }

  logout(auth: AuthContext): Promise<void> {
    return this.sessions.revokeFamily(auth.familyId, 'logout', this.clock.now());
  }

  logoutEverywhere(userId: string, reason: string, keepFamilyId?: string): Promise<void> {
    return this.sessions.revokeAllForUser(userId, reason, this.clock.now(), keepFamilyId);
  }

  private isLive(session: SessionRecord, now: Date): boolean {
    return (
      !session.revokedAt &&
      !session.rotatedAt &&
      session.refreshExpiresAt > now &&
      session.userStatus === 'active'
    );
  }
}
