import type { Db } from '../../db/pool';
import { query } from '../../db/pool';
import { eventBus } from '../../shared/event-bus';
import { storage } from '../attachments/storage';

export interface DeletedChats {
  storageKeys: string[];
  chats: Array<{ chatId: number; memberIds: number[] }>;
}

/** Permanently deletes chats with their messages and attachment rows; returns what must be cleaned up after commit. */
export async function deleteChatsInTx(db: Db, chatIds: number[]): Promise<DeletedChats> {
  if (!chatIds.length) return { storageKeys: [], chats: [] };
  const keys = await query<{ storage_key: string }>(
    `SELECT storage_key FROM attachments WHERE chat_id = ANY($1::bigint[])`,
    [chatIds],
    db,
  );
  const members = await query<{ chat_id: number; ids: number[] }>(
    `SELECT chat_id, array_agg(user_id) AS ids FROM chat_members WHERE chat_id = ANY($1::bigint[]) GROUP BY chat_id`,
    [chatIds],
    db,
  );
  await query(`DELETE FROM chats WHERE id = ANY($1::bigint[])`, [chatIds], db);
  const memberMap = new Map(members.map((m) => [m.chat_id, m.ids.map(Number)]));
  return {
    storageKeys: keys.map((k) => k.storage_key),
    chats: chatIds.map((chatId) => ({ chatId, memberIds: memberMap.get(chatId) ?? [] })),
  };
}

export async function finalizeChatDeletion(deleted: DeletedChats): Promise<void> {
  for (const chat of deleted.chats) eventBus.publish('chat.deleted', chat);
  await storage.remove(deleted.storageKeys);
}
