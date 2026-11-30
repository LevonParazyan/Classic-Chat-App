import { config } from '../../config';
import { query, queryOne, transaction } from '../../db/pool';
import { eventBus } from '../../shared/event-bus';
import { badRequest, conflict, isUniqueViolation, unauthorized } from '../../shared/errors';
import { deleteChatsInTx, finalizeChatDeletion } from '../chats/chat-deletion';
import { sendMail } from './mailer';
import { hashPassword, randomToken, sha256, verifyPassword } from './password';
import { revokeAllSessions } from './sessions.service';

export interface UserDto {
  id: number;
  username: string;
  email: string;
}

interface UserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
}

const toDto = (u: UserRow): UserDto => ({ id: u.id, username: u.username, email: u.email });

export async function register(email: string, username: string, password: string): Promise<UserDto> {
  const hash = await hashPassword(password);
  try {
    const row = await queryOne<UserRow>(
      `INSERT INTO users (email, username, password_hash) VALUES ($1, $2, $3) RETURNING *`,
      [email.trim().toLowerCase(), username.trim(), hash],
    );
    return toDto(row!);
  } catch (err) {
    if (isUniqueViolation(err, 'users_email_uq')) throw conflict('Email is already registered', 'email_taken');
    if (isUniqueViolation(err, 'users_username_uq')) throw conflict('Username is already taken', 'username_taken');
    throw err;
  }
}

export async function authenticate(email: string, password: string): Promise<UserDto> {
  const row = await queryOne<UserRow>(`SELECT * FROM users WHERE lower(email) = lower($1)`, [email.trim()]);
  if (!row || !(await verifyPassword(password, row.password_hash))) throw unauthorized('Invalid email or password');
  return toDto(row);
}

export async function getUser(userId: number): Promise<UserDto> {
  const row = await queryOne<UserRow>(`SELECT * FROM users WHERE id = $1`, [userId]);
  if (!row) throw unauthorized();
  return toDto(row);
}

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await queryOne<UserRow>(`SELECT * FROM users WHERE lower(email) = lower($1)`, [email.trim()]);
  if (!user) return; // do not reveal whether the email is registered
  const token = randomToken();
  await query(
    `INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval)`,
    [sha256(token), user.id, String(config.passwordResetTtlMs)],
  );
  const link = `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
  await sendMail(user.email, 'Password reset', `Hello ${user.username},\n\nReset your password here: ${link}\n\nThe link expires in 1 hour.`);
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const hash = await hashPassword(newPassword);
  const userId = await transaction(async (db) => {
    const row = await queryOne<{ user_id: number }>(
      `UPDATE password_resets SET used_at = now()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
      [sha256(token)],
      db,
    );
    if (!row) throw badRequest('Reset link is invalid or expired', 'invalid_token');
    await query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [row.user_id, hash], db);
    return row.user_id;
  });
  await revokeAllSessions(userId);
}

export async function changePassword(userId: number, currentPassword: string, newPassword: string): Promise<void> {
  const row = await queryOne<UserRow>(`SELECT * FROM users WHERE id = $1`, [userId]);
  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) throw badRequest('Current password is incorrect', 'wrong_password');
  await query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [userId, await hashPassword(newPassword)]);
}

/**
 * Removes the account. Rooms owned by the user and the user's personal dialogs are deleted with all
 * messages and files; memberships elsewhere disappear; authored messages in other rooms stay as "deleted user".
 */
export async function deleteAccount(userId: number, password: string): Promise<void> {
  const row = await queryOne<UserRow>(`SELECT * FROM users WHERE id = $1`, [userId]);
  if (!row || !(await verifyPassword(password, row.password_hash))) throw badRequest('Password is incorrect', 'wrong_password');

  const result = await transaction(async (db) => {
    const sessionIds = (await query<{ id: string }>(`SELECT id FROM sessions WHERE user_id = $1`, [userId], db)).map((r) => r.id);
    const ownedOrDirect = await query<{ id: number }>(
      `SELECT id FROM chats WHERE owner_id = $1
       UNION SELECT c.id FROM chats c JOIN chat_members m ON m.chat_id = c.id WHERE c.kind = 'direct' AND m.user_id = $1`,
      [userId],
      db,
    );
    const deleted = await deleteChatsInTx(db, ownedOrDirect.map((r) => r.id));
    const otherRooms = await query<{ chat_id: number }>(`SELECT chat_id FROM chat_members WHERE user_id = $1`, [userId], db);
    const contacts = await query<{ id: number }>(
      `SELECT CASE WHEN user_low = $1 THEN user_high ELSE user_low END AS id FROM friendships WHERE $1 IN (user_low, user_high)
       UNION SELECT to_user_id FROM friend_requests WHERE from_user_id = $1
       UNION SELECT from_user_id FROM friend_requests WHERE to_user_id = $1`,
      [userId],
      db,
    );
    await query(`DELETE FROM users WHERE id = $1`, [userId], db);
    return { deleted, sessionIds, otherRooms: otherRooms.map((r) => r.chat_id), contacts: contacts.map((c) => c.id) };
  });

  await finalizeChatDeletion(result.deleted);
  for (const chatId of result.otherRooms) eventBus.publish('member.removed', { chatId, userId, reason: 'left' });
  if (result.contacts.length) eventBus.publish('contacts.changed', { userIds: result.contacts });
  eventBus.publish('session.revoked', { sessionIds: result.sessionIds });
}
