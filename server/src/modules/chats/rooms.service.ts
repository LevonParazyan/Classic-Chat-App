import { query, queryOne, transaction } from '../../db/pool';
import { eventBus } from '../../shared/event-bus';
import { badRequest, conflict, forbidden, isUniqueViolation, notFound } from '../../shared/errors';
import { findUserByUsername, isBlockedEitherWay, type UserRef } from '../contacts/contacts.service';
import { deleteChatsInTx, finalizeChatDeletion } from './chat-deletion';
import { requireMembership, type ChatRow } from './chats.service';
import * as policy from './permissions';
import type { Role } from './permissions';

export interface RoomInput {
  name: string;
  description: string;
  visibility: 'public' | 'private';
}

export interface CatalogEntryDto {
  id: number;
  name: string;
  description: string;
  memberCount: number;
  joined: boolean;
  banned: boolean;
}

export interface RoomDetailsDto {
  id: number;
  name: string;
  description: string;
  visibility: 'public' | 'private';
  owner: UserRef | null;
  admins: UserRef[];
  myRole: Role;
}

export interface BanDto {
  user: UserRef;
  bannedBy: UserRef | null;
  createdAt: string;
}

export interface InvitationDto {
  chatId: number;
  roomName: string;
  description: string;
  invitedBy: UserRef | null;
  createdAt: string;
}

async function requireRoom(chatId: number, userId: number) {
  const access = await requireMembership(chatId, userId);
  if (access.chat.kind !== 'room') throw notFound('Room not found');
  return access;
}

async function roleOf(chatId: number, userId: number): Promise<Role | null> {
  const row = await queryOne<{ role: Role }>(`SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2`, [chatId, userId]);
  return row?.role ?? null;
}

export async function publicCatalog(userId: number, search: string): Promise<CatalogEntryDto[]> {
  const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await query<{ id: number; name: string; description: string; member_count: number; joined: boolean; banned: boolean }>(
    `SELECT c.id, c.name, c.description,
            (SELECT count(*) FROM chat_members m WHERE m.chat_id = c.id) AS member_count,
            EXISTS (SELECT 1 FROM chat_members m WHERE m.chat_id = c.id AND m.user_id = $1) AS joined,
            EXISTS (SELECT 1 FROM room_bans b WHERE b.chat_id = c.id AND b.user_id = $1) AS banned
       FROM chats c
      WHERE c.kind = 'room' AND c.visibility = 'public' AND (c.name ILIKE $2 OR c.description ILIKE $2)
      ORDER BY member_count DESC, lower(c.name)
      LIMIT 200`,
    [userId, pattern],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, memberCount: r.member_count, joined: r.joined, banned: r.banned }));
}

export async function getRoomDetails(chatId: number, userId: number): Promise<RoomDetailsDto> {
  const { chat, role } = await requireRoom(chatId, userId);
  const staff = await query<{ id: number; username: string; role: Role }>(
    `SELECT u.id, u.username, m.role FROM chat_members m JOIN users u ON u.id = m.user_id
      WHERE m.chat_id = $1 AND m.role IN ('owner', 'admin') ORDER BY m.role DESC, lower(u.username)`,
    [chatId],
  );
  const owner = staff.find((s) => s.role === 'owner');
  return {
    id: chat.id,
    name: chat.name!,
    description: chat.description,
    visibility: chat.visibility!,
    owner: owner ? { id: owner.id, username: owner.username } : null,
    admins: staff.map((s) => ({ id: s.id, username: s.username })),
    myRole: role,
  };
}

export async function createRoom(userId: number, input: RoomInput): Promise<number> {
  try {
    const chatId = await transaction(async (db) => {
      const chat = await queryOne<{ id: number }>(
        `INSERT INTO chats (kind, name, description, visibility, owner_id) VALUES ('room', $1, $2, $3, $4) RETURNING id`,
        [input.name.trim(), input.description.trim(), input.visibility, userId],
        db,
      );
      await query(`INSERT INTO chat_members (chat_id, user_id, role) VALUES ($1, $2, 'owner')`, [chat!.id, userId], db);
      return chat!.id;
    });
    eventBus.publish('member.joined', { chatId, userId });
    return chatId;
  } catch (err) {
    if (isUniqueViolation(err, 'chats_room_name_uq')) throw conflict('A room with this name already exists', 'room_name_taken');
    throw err;
  }
}

export async function updateRoom(chatId: number, userId: number, input: RoomInput): Promise<void> {
  const { role } = await requireRoom(chatId, userId);
  if (!policy.canEditRoom(role)) throw forbidden('Only the owner can change room settings');
  try {
    await query(`UPDATE chats SET name = $2, description = $3, visibility = $4 WHERE id = $1`, [
      chatId,
      input.name.trim(),
      input.description.trim(),
      input.visibility,
    ]);
  } catch (err) {
    if (isUniqueViolation(err, 'chats_room_name_uq')) throw conflict('A room with this name already exists', 'room_name_taken');
    throw err;
  }
  eventBus.publish('chat.updated', { chatId });
}

export async function deleteRoom(chatId: number, userId: number): Promise<void> {
  const { role } = await requireRoom(chatId, userId);
  if (!policy.canDeleteRoom(role)) throw forbidden('Only the owner can delete the room');
  const deleted = await transaction((db) => deleteChatsInTx(db, [chatId]));
  await finalizeChatDeletion(deleted);
}

export async function joinRoom(chatId: number, userId: number): Promise<void> {
  const chat = await queryOne<ChatRow>(`SELECT * FROM chats WHERE id = $1 AND kind = 'room'`, [chatId]);
  if (!chat) throw notFound('Room not found');
  if (await roleOf(chatId, userId)) return;
  if (await queryOne(`SELECT 1 FROM room_bans WHERE chat_id = $1 AND user_id = $2`, [chatId, userId])) {
    throw forbidden('You are banned from this room');
  }
  const invited = await queryOne(`SELECT 1 FROM room_invitations WHERE chat_id = $1 AND user_id = $2`, [chatId, userId]);
  if (chat.visibility === 'private' && !invited) throw notFound('Room not found');
  await transaction(async (db) => {
    await query(`INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [chatId, userId], db);
    await query(`DELETE FROM room_invitations WHERE chat_id = $1 AND user_id = $2`, [chatId, userId], db);
  });
  eventBus.publish('member.joined', { chatId, userId });
}

export async function leaveRoom(chatId: number, userId: number): Promise<void> {
  const { role } = await requireRoom(chatId, userId);
  if (role === 'owner') throw badRequest('The owner cannot leave the room; delete it instead');
  await query(`DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2`, [chatId, userId]);
  eventBus.publish('member.removed', { chatId, userId, reason: 'left' });
}

export async function setAdmin(chatId: number, actorId: number, targetId: number, grant: boolean): Promise<void> {
  const { role } = await requireRoom(chatId, actorId);
  const targetRole = await roleOf(chatId, targetId);
  if (!targetRole) throw notFound('User is not a member of this room');
  const allowed = grant ? policy.canGrantAdmin(role, targetRole) : policy.canRevokeAdmin(role, targetRole);
  if (!allowed) throw forbidden();
  await query(`UPDATE chat_members SET role = $3 WHERE chat_id = $1 AND user_id = $2`, [chatId, targetId, grant ? 'admin' : 'member']);
  eventBus.publish('member.roleChanged', { chatId, userId: targetId });
}

/** Removing a member is a ban (2.4.8): they leave the room and cannot rejoin until unbanned. */
export async function banFromRoom(chatId: number, actorId: number, targetId: number): Promise<void> {
  const { role } = await requireRoom(chatId, actorId);
  const targetRole = (await roleOf(chatId, targetId)) ?? 'member';
  if (actorId === targetId || !policy.canBan(role, targetRole)) throw forbidden();
  if (!(await queryOne(`SELECT 1 FROM users WHERE id = $1`, [targetId]))) throw notFound('User not found');
  const wasMember = await transaction(async (db) => {
    const removed = await query(`DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2 RETURNING 1`, [chatId, targetId], db);
    await query(`DELETE FROM room_invitations WHERE chat_id = $1 AND user_id = $2`, [chatId, targetId], db);
    await query(
      `INSERT INTO room_bans (chat_id, user_id, banned_by) VALUES ($1, $2, $3)
       ON CONFLICT (chat_id, user_id) DO UPDATE SET banned_by = EXCLUDED.banned_by, created_at = now()`,
      [chatId, targetId, actorId],
      db,
    );
    return removed.length > 0;
  });
  if (wasMember) eventBus.publish('member.removed', { chatId, userId: targetId, reason: 'banned' });
  eventBus.publish('room.bansChanged', { chatId });
}

export async function listBans(chatId: number, actorId: number): Promise<BanDto[]> {
  const { role } = await requireRoom(chatId, actorId);
  if (!policy.canManageBans(role)) throw forbidden();
  const rows = await query<{ user_id: number; username: string; by_id: number | null; by_name: string | null; created_at: Date }>(
    `SELECT b.user_id, u.username, b.banned_by AS by_id, bu.username AS by_name, b.created_at
       FROM room_bans b JOIN users u ON u.id = b.user_id LEFT JOIN users bu ON bu.id = b.banned_by
      WHERE b.chat_id = $1 ORDER BY b.created_at DESC`,
    [chatId],
  );
  return rows.map((r) => ({
    user: { id: r.user_id, username: r.username },
    bannedBy: r.by_id ? { id: r.by_id, username: r.by_name! } : null,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function unbanFromRoom(chatId: number, actorId: number, targetId: number): Promise<void> {
  const { role } = await requireRoom(chatId, actorId);
  if (!policy.canManageBans(role)) throw forbidden();
  await query(`DELETE FROM room_bans WHERE chat_id = $1 AND user_id = $2`, [chatId, targetId]);
  eventBus.publish('room.bansChanged', { chatId });
}

export async function inviteToRoom(chatId: number, actorId: number, username: string): Promise<void> {
  await requireRoom(chatId, actorId);
  const target = await findUserByUsername(username);
  if (await roleOf(chatId, target.id)) throw conflict(`${target.username} is already a member`);
  // A user ban means no contact "in any way" (2.3.5), which includes room invitations.
  if (await isBlockedEitherWay(actorId, target.id)) throw forbidden(`You cannot invite ${target.username}`);
  if (await queryOne(`SELECT 1 FROM room_bans WHERE chat_id = $1 AND user_id = $2`, [chatId, target.id])) {
    throw forbidden(`${target.username} is banned from this room`);
  }
  await query(
    `INSERT INTO room_invitations (chat_id, user_id, invited_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [chatId, target.id, actorId],
  );
  eventBus.publish('invitation.created', { chatId, userId: target.id });
}

export async function listMyInvitations(userId: number): Promise<InvitationDto[]> {
  const rows = await query<{ chat_id: number; name: string; description: string; by_id: number | null; by_name: string | null; created_at: Date }>(
    `SELECT i.chat_id, c.name, c.description, i.invited_by AS by_id, u.username AS by_name, i.created_at
       FROM room_invitations i JOIN chats c ON c.id = i.chat_id LEFT JOIN users u ON u.id = i.invited_by
      WHERE i.user_id = $1 ORDER BY i.created_at DESC`,
    [userId],
  );
  return rows.map((r) => ({
    chatId: r.chat_id,
    roomName: r.name,
    description: r.description,
    invitedBy: r.by_id ? { id: r.by_id, username: r.by_name! } : null,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function declineInvitation(chatId: number, userId: number): Promise<void> {
  await query(`DELETE FROM room_invitations WHERE chat_id = $1 AND user_id = $2`, [chatId, userId]);
}
