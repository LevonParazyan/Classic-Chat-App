import { config } from '../../config';
import { query, queryOne } from '../../db/pool';
import { eventBus } from '../../shared/event-bus';
import { notFound } from '../../shared/errors';
import { randomToken, sha256 } from './password';

export interface AuthContext {
  userId: number;
  username: string;
  sessionId: string;
  persistent: boolean;
  /** True when this lookup slid the expiry forward, so the cookie should be re-issued too. */
  renewed: boolean;
}

export interface SessionDto {
  id: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

const LAST_SEEN_RESOLUTION_MS = 60_000;

function ttl(persistent: boolean) {
  return persistent ? config.session.persistentTtlMs : config.session.browserSessionTtlMs;
}

export async function createSession(userId: number, persistent: boolean, userAgent: string, ip: string) {
  const token = randomToken();
  const row = await queryOne<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, user_agent, ip, persistent, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + ($6 || ' milliseconds')::interval) RETURNING id`,
    [userId, sha256(token), userAgent.slice(0, 500), ip, persistent, String(ttl(persistent))],
  );
  return { token, sessionId: row!.id };
}

/** Resolves a raw cookie token to an auth context, sliding the expiry window forward. */
export async function resolveSession(token: string | undefined): Promise<AuthContext | null> {
  if (!token) return null;
  const row = await queryOne<{ id: string; user_id: number; username: string; persistent: boolean; last_seen_at: Date }>(
    `SELECT s.id, s.user_id, u.username, s.persistent, s.last_seen_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  if (!row) return null;
  const renewed = Date.now() - row.last_seen_at.getTime() > LAST_SEEN_RESOLUTION_MS;
  if (renewed) {
    await query(
      `UPDATE sessions SET last_seen_at = now(), expires_at = now() + ($2 || ' milliseconds')::interval WHERE id = $1`,
      [row.id, String(ttl(row.persistent))],
    );
  }
  return { userId: row.user_id, username: row.username, sessionId: row.id, persistent: row.persistent, renewed };
}

export async function listSessions(userId: number, currentSessionId: string): Promise<SessionDto[]> {
  const rows = await query<{ id: string; user_agent: string; ip: string; created_at: Date; last_seen_at: Date }>(
    `SELECT id, user_agent, ip, created_at, last_seen_at FROM sessions
      WHERE user_id = $1 AND expires_at > now() ORDER BY last_seen_at DESC`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    userAgent: r.user_agent,
    ip: r.ip,
    createdAt: r.created_at.toISOString(),
    lastSeenAt: r.last_seen_at.toISOString(),
    current: r.id === currentSessionId,
  }));
}

export async function revokeSession(userId: number, sessionId: string): Promise<void> {
  const rows = await query(`DELETE FROM sessions WHERE id = $1 AND user_id = $2 RETURNING id`, [sessionId, userId]);
  if (!rows.length) throw notFound('Session not found');
  eventBus.publish('session.revoked', { sessionIds: [sessionId] });
}

export async function revokeAllSessions(userId: number, exceptSessionId?: string): Promise<void> {
  const rows = await query<{ id: string }>(
    `DELETE FROM sessions WHERE user_id = $1 AND ($2::uuid IS NULL OR id <> $2) RETURNING id`,
    [userId, exceptSessionId ?? null],
  );
  if (rows.length) eventBus.publish('session.revoked', { sessionIds: rows.map((r) => r.id) });
}

export async function purgeExpiredSessions(): Promise<void> {
  await query(`DELETE FROM sessions WHERE expires_at <= now()`);
  await query(`DELETE FROM password_resets WHERE expires_at <= now()`);
}
