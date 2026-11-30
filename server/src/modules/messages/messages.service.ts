import { config } from '../../config';
import type { Db } from '../../db/pool';
import { query, queryOne, transaction } from '../../db/pool';
import { eventBus } from '../../shared/event-bus';
import { badRequest, forbidden, notFound } from '../../shared/errors';
import { storage } from '../attachments/storage';
import { assertCanPost, requireMembership } from '../chats/chats.service';
import { canDeleteMessage } from '../chats/permissions';
import type { AttachmentDto, MessageDto } from './messages.types';

const REPLY_SNIPPET_CHARS = 200;

/** Recently sent "userId:clientId" -> message id, so a retried send (e.g. after an ack timeout) is not stored twice. */
const recentSends = new Map<string, number>();
const RECENT_SENDS_MAX = 5000;

function rememberSend(key: string, messageId: number) {
  recentSends.set(key, messageId);
  if (recentSends.size > RECENT_SENDS_MAX) recentSends.delete(recentSends.keys().next().value!);
}

interface MessageRow {
  id: number;
  chat_id: number;
  author_id: number | null;
  author_name: string | null;
  body: string;
  created_at: Date;
  edited_at: Date | null;
  reply_to_id: number | null;
  reply_body: string | null;
  reply_author: string | null;
  attachments: AttachmentDto[];
}

const SELECT_MESSAGES = `
  SELECT m.id, m.chat_id, m.author_id, u.username AS author_name, m.body, m.created_at, m.edited_at,
         m.reply_to_id, left(r.body, ${REPLY_SNIPPET_CHARS}) AS reply_body, ru.username AS reply_author,
         COALESCE((
           SELECT json_agg(json_build_object('id', a.id, 'name', a.original_name, 'mimeType', a.mime_type,
                                             'size', a.size_bytes, 'isImage', a.is_image, 'comment', a.comment)
                           ORDER BY a.created_at)
             FROM attachments a WHERE a.message_id = m.id
         ), '[]'::json) AS attachments
    FROM messages m
    LEFT JOIN users u ON u.id = m.author_id
    LEFT JOIN messages r ON r.id = m.reply_to_id
    LEFT JOIN users ru ON ru.id = r.author_id`;

function toDto(r: MessageRow): MessageDto {
  return {
    id: r.id,
    chatId: r.chat_id,
    author: r.author_id ? { id: r.author_id, username: r.author_name! } : null,
    body: r.body,
    createdAt: r.created_at.toISOString(),
    editedAt: r.edited_at?.toISOString() ?? null,
    replyTo: r.reply_to_id ? { id: r.reply_to_id, author: r.reply_author, body: r.reply_body ?? '' } : null,
    attachments: r.attachments,
  };
}

async function loadMessage(messageId: number, db?: Db): Promise<MessageDto> {
  const row = await queryOne<MessageRow>(`${SELECT_MESSAGES} WHERE m.id = $1`, [messageId], db);
  if (!row) throw notFound('Message not found');
  return toDto(row);
}

function validateBody(body: string) {
  if (Buffer.byteLength(body, 'utf8') > config.limits.messageBytes) {
    throw badRequest('Message is too long (max 3 KB)', 'message_too_long');
  }
}

/** Keyset pagination: newest first page, then older pages via `before`; returned oldest-to-newest. */
export async function history(chatId: number, userId: number, before: number | undefined, limit: number): Promise<MessageDto[]> {
  await requireMembership(chatId, userId);
  const rows = await query<MessageRow>(
    `${SELECT_MESSAGES} WHERE m.chat_id = $1 AND ($2::bigint IS NULL OR m.id < $2) ORDER BY m.id DESC LIMIT $3`,
    [chatId, before ?? null, limit],
  );
  return rows.reverse().map(toDto);
}

export interface SendMessageInput {
  body: string;
  replyToId?: number | null;
  attachmentIds?: string[];
  clientId?: string;
}

export async function sendMessage(chatId: number, userId: number, input: SendMessageInput): Promise<MessageDto> {
  const body = input.body.replace(/\r\n/g, '\n');
  const attachmentIds = input.attachmentIds ?? [];
  validateBody(body);
  if (!body.trim() && attachmentIds.length === 0) throw badRequest('Message is empty');

  const dedupeKey = input.clientId ? `${userId}:${input.clientId}` : null;
  const previousId = dedupeKey ? recentSends.get(dedupeKey) : undefined;
  if (previousId) {
    await requireMembership(chatId, userId);
    return loadMessage(previousId);
  }

  const message = await transaction(async (db) => {
    const access = await requireMembership(chatId, userId, db);
    await assertCanPost(access, userId, db);
    if (input.replyToId) {
      const target = await queryOne(`SELECT 1 FROM messages WHERE id = $1 AND chat_id = $2`, [input.replyToId, chatId], db);
      if (!target) throw badRequest('The message you reply to no longer exists');
    }
    const row = await queryOne<{ id: number }>(
      `INSERT INTO messages (chat_id, author_id, body, reply_to_id) VALUES ($1, $2, $3, $4) RETURNING id`,
      [chatId, userId, body, input.replyToId ?? null],
      db,
    );
    if (attachmentIds.length) {
      const claimed = await query(
        `UPDATE attachments SET message_id = $1
          WHERE id = ANY($2::uuid[]) AND chat_id = $3 AND uploader_id = $4 AND message_id IS NULL RETURNING id`,
        [row!.id, attachmentIds, chatId, userId],
        db,
      );
      if (claimed.length !== attachmentIds.length) throw badRequest('Some attachments are invalid or already sent');
    }
    return loadMessage(row!.id, db);
  });

  if (dedupeKey) rememberSend(dedupeKey, message.id);
  eventBus.publish('message.created', { chatId, message });
  return message;
}

async function requireOwnAccess(messageId: number, userId: number) {
  const msg = await queryOne<{ chat_id: number; author_id: number | null }>(`SELECT chat_id, author_id FROM messages WHERE id = $1`, [messageId]);
  if (!msg) throw notFound('Message not found');
  const access = await requireMembership(msg.chat_id, userId);
  return { msg, access };
}

export async function editMessage(messageId: number, userId: number, body: string): Promise<MessageDto> {
  validateBody(body);
  const { msg, access } = await requireOwnAccess(messageId, userId);
  if (msg.author_id !== userId) throw forbidden('You can edit only your own messages');
  await assertCanPost(access, userId);
  const hasAttachments = await queryOne(`SELECT 1 FROM attachments WHERE message_id = $1`, [messageId]);
  if (!body.trim() && !hasAttachments) throw badRequest('Message is empty');
  await query(`UPDATE messages SET body = $2, edited_at = now() WHERE id = $1`, [messageId, body.replace(/\r\n/g, '\n')]);
  const message = await loadMessage(messageId);
  eventBus.publish('message.updated', { chatId: msg.chat_id, message });
  return message;
}

export async function deleteMessage(messageId: number, userId: number): Promise<void> {
  const { msg, access } = await requireOwnAccess(messageId, userId);
  if (!canDeleteMessage(access.chat.kind, access.role, msg.author_id === userId)) throw forbidden();
  const keys = await transaction(async (db) => {
    const files = await query<{ storage_key: string }>(`SELECT storage_key FROM attachments WHERE message_id = $1`, [messageId], db);
    await query(`DELETE FROM messages WHERE id = $1`, [messageId], db);
    return files.map((f) => f.storage_key);
  });
  await storage.remove(keys);
  eventBus.publish('message.deleted', { chatId: msg.chat_id, messageId });
}
