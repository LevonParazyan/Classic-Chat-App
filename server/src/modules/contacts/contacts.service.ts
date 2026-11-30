import type { Db } from '../../db/pool';
import { query, queryOne, transaction } from '../../db/pool';
import { eventBus } from '../../shared/event-bus';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import { presence, type PresenceStatus } from '../presence/presence.service';

export interface UserRef {
  id: number;
  username: string;
}

export interface ContactsDto {
  friends: Array<UserRef & { status: PresenceStatus; directChatId: number | null }>;
  incoming: Array<{ id: number; from: UserRef; message: string; createdAt: string }>;
  outgoing: Array<{ id: number; to: UserRef; message: string; createdAt: string }>;
  banned: UserRef[];
}

const pair = (a: number, b: number) => (a < b ? [a, b] : [b, a]);
export const directKey = (a: number, b: number) => pair(a, b).join(':');

export async function areFriends(a: number, b: number, db?: Db): Promise<boolean> {
  const [low, high] = pair(a, b);
  return !!(await queryOne(`SELECT 1 FROM friendships WHERE user_low = $1 AND user_high = $2`, [low, high], db));
}

export async function isBlockedEitherWay(a: number, b: number, db?: Db): Promise<boolean> {
  return !!(await queryOne(
    `SELECT 1 FROM user_bans WHERE (banner_id = $1 AND banned_id = $2) OR (banner_id = $2 AND banned_id = $1)`,
    [a, b],
    db,
  ));
}

/** Personal messaging requires friendship and no ban in either direction (2.3.6). */
export async function canMessageDirectly(a: number, b: number, db?: Db): Promise<boolean> {
  return (await areFriends(a, b, db)) && !(await isBlockedEitherWay(a, b, db));
}

export async function findUserByUsername(username: string): Promise<UserRef> {
  const user = await queryOne<UserRef>(`SELECT id, username FROM users WHERE lower(username) = lower($1)`, [username.trim()]);
  if (!user) throw notFound(`User "${username}" not found`);
  return user;
}

export async function listContacts(userId: number): Promise<ContactsDto> {
  const friends = await query<{ id: number; username: string; direct_chat_id: number | null }>(
    `SELECT u.id, u.username, c.id AS direct_chat_id
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.user_low = $1 THEN f.user_high ELSE f.user_low END
       LEFT JOIN chats c ON c.direct_key = (LEAST($1, u.id)::text || ':' || GREATEST($1, u.id)::text)
      WHERE $1 IN (f.user_low, f.user_high)
      ORDER BY lower(u.username)`,
    [userId],
  );
  const requests = await query<{ id: number; from_id: number; from_name: string; to_id: number; to_name: string; message: string; created_at: Date }>(
    `SELECT r.id, r.from_user_id AS from_id, fu.username AS from_name, r.to_user_id AS to_id, tu.username AS to_name, r.message, r.created_at
       FROM friend_requests r JOIN users fu ON fu.id = r.from_user_id JOIN users tu ON tu.id = r.to_user_id
      WHERE r.from_user_id = $1 OR r.to_user_id = $1
      ORDER BY r.created_at DESC`,
    [userId],
  );
  const banned = await query<UserRef>(
    `SELECT u.id, u.username FROM user_bans b JOIN users u ON u.id = b.banned_id WHERE b.banner_id = $1 ORDER BY lower(u.username)`,
    [userId],
  );
  return {
    friends: friends.map((f) => ({ id: f.id, username: f.username, status: presence.status(f.id), directChatId: f.direct_chat_id })),
    incoming: requests
      .filter((r) => r.to_id === userId)
      .map((r) => ({ id: r.id, from: { id: r.from_id, username: r.from_name }, message: r.message, createdAt: r.created_at.toISOString() })),
    outgoing: requests
      .filter((r) => r.from_id === userId)
      .map((r) => ({ id: r.id, to: { id: r.to_id, username: r.to_name }, message: r.message, createdAt: r.created_at.toISOString() })),
    banned,
  };
}

export async function sendFriendRequest(userId: number, target: { username?: string; userId?: number }, message: string): Promise<void> {
  const other = target.userId
    ? await queryOne<UserRef>(`SELECT id, username FROM users WHERE id = $1`, [target.userId])
    : await findUserByUsername(target.username ?? '');
  if (!other) throw notFound('User not found');
  if (other.id === userId) throw badRequest('You cannot add yourself');
  if (await isBlockedEitherWay(userId, other.id)) throw forbidden('You cannot contact this user');
  if (await areFriends(userId, other.id)) throw conflict('Already in your contacts');

  await transaction(async (db) => {
    const reverse = await queryOne<{ id: number }>(
      `SELECT id FROM friend_requests WHERE from_user_id = $1 AND to_user_id = $2`,
      [other.id, userId],
      db,
    );
    if (reverse) {
      // Both sides asked for each other: treat as mutual confirmation.
      await acceptInTx(db, reverse.id, userId, other.id);
      return;
    }
    await query(
      `INSERT INTO friend_requests (from_user_id, to_user_id, message) VALUES ($1, $2, $3)
       ON CONFLICT (from_user_id, to_user_id) DO UPDATE SET message = EXCLUDED.message`,
      [userId, other.id, message],
      db,
    );
  });
  eventBus.publish('contacts.changed', { userIds: [userId, other.id] });
}

async function acceptInTx(db: Db, requestId: number, a: number, b: number) {
  const [low, high] = pair(a, b);
  await query(`DELETE FROM friend_requests WHERE id = $1 OR (from_user_id = $2 AND to_user_id = $3) OR (from_user_id = $3 AND to_user_id = $2)`, [requestId, a, b], db);
  await query(`INSERT INTO friendships (user_low, user_high) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [low, high], db);
}

export async function acceptFriendRequest(userId: number, requestId: number): Promise<void> {
  const request = await queryOne<{ from_user_id: number }>(
    `SELECT from_user_id FROM friend_requests WHERE id = $1 AND to_user_id = $2`,
    [requestId, userId],
  );
  if (!request) throw notFound('Friend request not found');
  if (await isBlockedEitherWay(userId, request.from_user_id)) throw forbidden('You cannot contact this user');
  await transaction((db) => acceptInTx(db, requestId, userId, request.from_user_id));
  eventBus.publish('contacts.changed', { userIds: [userId, request.from_user_id] });
}

/** Declines an incoming request or cancels an outgoing one. */
export async function deleteFriendRequest(userId: number, requestId: number): Promise<void> {
  const row = await queryOne<{ from_user_id: number; to_user_id: number }>(
    `DELETE FROM friend_requests WHERE id = $1 AND $2 IN (from_user_id, to_user_id) RETURNING from_user_id, to_user_id`,
    [requestId, userId],
  );
  if (!row) throw notFound('Friend request not found');
  eventBus.publish('contacts.changed', { userIds: [row.from_user_id, row.to_user_id] });
}

export async function removeFriend(userId: number, otherId: number): Promise<void> {
  const [low, high] = pair(userId, otherId);
  await query(`DELETE FROM friendships WHERE user_low = $1 AND user_high = $2`, [low, high]);
  eventBus.publish('contacts.changed', { userIds: [userId, otherId] });
}

export async function banUser(userId: number, otherId: number): Promise<void> {
  if (userId === otherId) throw badRequest('You cannot ban yourself');
  const exists = await queryOne(`SELECT 1 FROM users WHERE id = $1`, [otherId]);
  if (!exists) throw notFound('User not found');
  const [low, high] = pair(userId, otherId);
  await transaction(async (db) => {
    await query(`INSERT INTO user_bans (banner_id, banned_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, otherId], db);
    await query(`DELETE FROM friendships WHERE user_low = $1 AND user_high = $2`, [low, high], db);
    await query(
      `DELETE FROM friend_requests WHERE (from_user_id = $1 AND to_user_id = $2) OR (from_user_id = $2 AND to_user_id = $1)`,
      [userId, otherId],
      db,
    );
  });
  eventBus.publish('contacts.changed', { userIds: [userId, otherId] });
}

export async function unbanUser(userId: number, otherId: number): Promise<void> {
  await query(`DELETE FROM user_bans WHERE banner_id = $1 AND banned_id = $2`, [userId, otherId]);
  eventBus.publish('contacts.changed', { userIds: [userId, otherId] });
}

/** Users whose UI shows this user's presence: friends plus everyone sharing a chat. */
export async function presenceAudience(userId: number): Promise<number[]> {
  const rows = await query<{ id: number }>(
    `SELECT CASE WHEN user_low = $1 THEN user_high ELSE user_low END AS id FROM friendships WHERE $1 IN (user_low, user_high)
     UNION
     SELECT DISTINCT other.user_id FROM chat_members mine JOIN chat_members other ON other.chat_id = mine.chat_id
      WHERE mine.user_id = $1 AND other.user_id <> $1`,
    [userId],
  );
  return rows.map((r) => r.id);
}
