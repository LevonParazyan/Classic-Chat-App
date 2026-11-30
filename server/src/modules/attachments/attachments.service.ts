import fs from 'node:fs';
import { config } from '../../config';
import { query, queryOne } from '../../db/pool';
import { badRequest, notFound } from '../../shared/errors';
import { assertCanPost, requireMembership } from '../chats/chats.service';
import type { AttachmentDto } from '../messages/messages.types';
import { storage } from './storage';

/** Only raster formats are rendered inline; anything else (incl. SVG) is always served as a download. */
const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif']);
const PENDING_TTL_HOURS = 24;

export interface UploadedFile {
  path: string;
  originalName: string;
  mimeType: string;
  size: number;
}

/** Stores an upload as a pending attachment; it becomes visible once claimed by a sent message. */
export async function uploadAttachment(chatId: number, userId: number, file: UploadedFile, comment: string): Promise<AttachmentDto> {
  try {
    const access = await requireMembership(chatId, userId);
    await assertCanPost(access, userId);
    const isImage = INLINE_IMAGE_TYPES.has(file.mimeType);
    if (isImage && file.size > config.limits.imageBytes) throw badRequest('Image is too large (max 3 MB)', 'image_too_large');
    if (file.size > config.limits.fileBytes) throw badRequest('File is too large (max 20 MB)', 'file_too_large');

    const key = storage.newKey();
    await storage.moveIn(file.path, key);
    const name = file.originalName.slice(0, 255) || 'file';
    const row = await queryOne<{ id: string }>(
      `INSERT INTO attachments (chat_id, uploader_id, original_name, mime_type, size_bytes, is_image, storage_key, comment)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [chatId, userId, name, file.mimeType, file.size, isImage, key, comment],
    );
    return { id: row!.id, name, mimeType: file.mimeType, size: file.size, isImage, comment };
  } finally {
    await fs.promises.unlink(file.path).catch(() => undefined);
  }
}

/** Download is allowed only to current chat members (and the uploader for a still-pending file). */
export async function getAttachmentForDownload(attachmentId: string, userId: number) {
  const row = await queryOne<{
    chat_id: number;
    message_id: number | null;
    uploader_id: number | null;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    is_image: boolean;
    storage_key: string;
  }>(`SELECT * FROM attachments WHERE id = $1`, [attachmentId]);
  if (!row) throw notFound('File not found');
  await requireMembership(row.chat_id, userId);
  if (row.message_id === null && row.uploader_id !== userId) throw notFound('File not found');
  return {
    path: storage.pathFor(row.storage_key),
    name: row.original_name,
    mimeType: row.mime_type,
    size: row.size_bytes,
    inlineAllowed: row.is_image,
  };
}

export async function discardPendingAttachment(attachmentId: string, userId: number): Promise<void> {
  const row = await queryOne<{ storage_key: string }>(
    `DELETE FROM attachments WHERE id = $1 AND uploader_id = $2 AND message_id IS NULL RETURNING storage_key`,
    [attachmentId, userId],
  );
  if (row) await storage.remove([row.storage_key]);
}

export async function purgeAbandonedUploads(): Promise<void> {
  const rows = await query<{ storage_key: string }>(
    `DELETE FROM attachments WHERE message_id IS NULL AND created_at < now() - interval '${PENDING_TTL_HOURS} hours' RETURNING storage_key`,
  );
  await storage.remove(rows.map((r) => r.storage_key));
}
