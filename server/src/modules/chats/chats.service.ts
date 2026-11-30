import type { Db } from '../../db/pool';
import { query, queryOne, transaction } from '../../db/pool';
import { eventBus } from '../../shared/event-bus';
import { forbidden, notFound } from '../../shared/errors';
import { canMessageDirectly, directKey } from '../contacts/contacts.service';
import { presence, type PresenceStatus } from '../presence/presence.service';
import type { ChatKind, Role } from './permissions';

export interface ChatRow {
  id: number;
  kind: ChatKind;
  name: string | null;
  description: string;
  visibility: 'public' | 'private' | null;
  owner_id: number | null;
}

export interface ChatAccess {
  chat: ChatRow;
  role: Role;
}

export interface ChatSummaryDto {
  id: number;
  kind: ChatKind;
  name: string;
  description: string;
  visibility: 'public' | 'private' | null;
  role: Role;
  unread: number;
  memberCount: number;
  lastMessageId: number;
  peer: { id: number; username: string; status: PresenceStatus } | null;
  canSend: boolean;
}

export interface MemberDto {
  id: number;
  username: string;
  role: Role;
  status: PresenceStatus;
}

/** Every chat read/write goes through this check; non-members get 404 so private rooms stay invisible. */
export async function requireMembership(chatId: number, userId: number, db?: Db): Promise<ChatAccess> {
  const row = await queryOne<ChatRow & { role: Role }>(
    `SELECT c.id, c.kind, c.name, c.description, c.visibility, c.owner_id, m.role
       FROM chats c JOIN chat_members m ON m.chat_id = c.id AND m.user_id = $2
      WHERE c.id = $1`,
    [chatId, userId],
    db,
  );
  if (!row) throw notFound('Chat not found');
  const { role, ...chat } = row;
  return { chat, role };
}

export async function directPeerId(chatId: number, userId: number, db?: Db): Promise<number | null> {
  const row = await queryOne<{ user_id: number }>(
    `SELECT user_id FROM chat_members WHERE chat_id = $1 AND user_id <> $2 LIMIT 1`,
    [chatId, userId],
    db,
  );
  return row?.user_id ?? null;
}

/** Room members can always post; personal dialogs freeze when friendship ends or either side bans. */
export async function assertCanPost(access: ChatAccess, userId: number, db?: Db): Promise<void> {
  if (access.chat.kind === 'room') return;
  const peerId = await directPeerId(access.chat.id, userId, db);
  if (!peerId || !(await canMessageDirectly(userId, peerId, db))) {
    throw forbidden('This conversation is read-only');
  }
}

export async function listMyChats(userId: number): Promise<ChatSummaryDto[]> {
  const rows = await query<
    ChatRow & {
      role: Role;
      unread: number;
      member_count: number;
      last_message_id: number | null;
      peer_id: number | null;
      peer_name: string | null;
      can_send: boolean;
    }
  >(
    `SELECT c.id, c.kind, c.name, c.description, c.visibility, c.owner_id, m.role,
            (SELECT count(*) FROM messages x
              WHERE x.chat_id = c.id AND x.id > m.last_read_message_id AND x.author_id IS DISTINCT FROM $1) AS unread,
            (SELECT count(*) FROM chat_members cm WHERE cm.chat_id = c.id) AS member_count,
            (SELECT max(x.id) FROM messages x WHERE x.chat_id = c.id) AS last_message_id,
            peer.id AS peer_id, peer.username AS peer_name,
            (c.kind = 'room' OR (
               peer.id IS NOT NULL
               AND EXISTS (SELECT 1 FROM friendships f WHERE f.user_low = LEAST($1, peer.id) AND f.user_high = GREATEST($1, peer.id))
               AND NOT EXISTS (SELECT 1 FROM user_bans b
                                WHERE (b.banner_id = $1 AND b.banned_id = peer.id) OR (b.banner_id = peer.id AND b.banned_id = $1))
            )) AS can_send
       FROM chat_members m
       JOIN chats c ON c.id = m.chat_id
       LEFT JOIN LATERAL (
         SELECT u.id, u.username FROM chat_members pm JOIN users u ON u.id = pm.user_id
          WHERE c.kind = 'direct' AND pm.chat_id = c.id AND pm.user_id <> $1 LIMIT 1
       ) peer ON true
      WHERE m.user_id = $1
      ORDER BY c.kind, lower(coalesce(c.name, peer.username))`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.kind === 'room' ? r.name! : (r.peer_name ?? 'deleted user'),
    description: r.description,
    visibility: r.visibility,
    role: r.role,
    unread: r.unread,
    memberCount: r.member_count,
    lastMessageId: r.last_message_id ?? 0,
    peer: r.peer_id ? { id: r.peer_id, username: r.peer_name!, status: presence.status(r.peer_id) } : null,
    canSend: r.can_send,
  }));
}

export async function listMembers(chatId: number, userId: number): Promise<MemberDto[]> {
  await requireMembership(chatId, userId);
  const rows = await query<{ id: number; username: string; role: Role }>(
    `SELECT u.id, u.username, m.role FROM chat_members m JOIN users u ON u.id = m.user_id
      WHERE m.chat_id = $1
      ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, lower(u.username)`,
    [chatId],
  );
  return rows.map((r) => ({ ...r, status: presence.status(r.id) }));
}

export async function markRead(chatId: number, userId: number, messageId: number): Promise<void> {
  const row = await queryOne(
    `UPDATE chat_members SET last_read_message_id = $3
      WHERE chat_id = $1 AND user_id = $2 AND last_read_message_id < $3 RETURNING 1`,
    [chatId, userId, messageId],
  );
  if (row) eventBus.publish('chat.read', { chatId, userId, messageId });
}

/** Returns the existing personal dialog with a user, creating it if the two may message each other. */
export async function openDirectChat(userId: number, otherId: number): Promise<number> {
  const key = directKey(userId, otherId);
  const existing = await queryOne<{ id: number }>(`SELECT id FROM chats WHERE direct_key = $1`, [key]);
  if (existing) return existing.id;
  if (userId === otherId || !(await canMessageDirectly(userId, otherId))) {
    throw forbidden('You can message only your contacts');
  }
  const chatId = await transaction(async (db) => {
    const chat = await queryOne<{ id: number }>(
      `INSERT INTO chats (kind, direct_key) VALUES ('direct', $1)
       ON CONFLICT (direct_key) DO UPDATE SET direct_key = EXCLUDED.direct_key RETURNING id`,
      [key],
      db,
    );
    await query(
      `INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING`,
      [chat!.id, userId, otherId],
      db,
    );
    return chat!.id;
  });
  eventBus.publish('member.joined', { chatId, userId });
  eventBus.publish('member.joined', { chatId, userId: otherId });
  return chatId;
}
