import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { query } from '../db/pool';
import { readSessionToken } from '../http/middleware';
import { resolveSession } from '../modules/auth/sessions.service';
import { markRead } from '../modules/chats/chats.service';
import { presenceAudience } from '../modules/contacts/contacts.service';
import { sendMessageSchema } from '../modules/messages/messages.routes';
import { sendMessage } from '../modules/messages/messages.service';
import { presence } from '../modules/presence/presence.service';
import { eventBus } from '../shared/event-bus';
import { AppError } from '../shared/errors';
import { idParam, parse } from '../shared/validation';

interface SocketData {
  userId: number;
  sessionId: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Events = Record<string, (...args: any[]) => void>;
type AppServer = Server<Events, Events, Events, SocketData>;
type AppSocket = Socket<Events, Events, Events, SocketData>;
type Ack = (response: { ok: true; [key: string]: unknown } | { ok: false; error: string }) => void;

const userRoom = (id: number) => `user:${id}`;
const chatRoom = (id: number) => `chat:${id}`;
const sessionRoom = (id: string) => `session:${id}`;

function errorMessage(err: unknown): string {
  if (err instanceof AppError) return err.message;
  console.error('[realtime]', err);
  return 'Internal server error';
}

/** Wraps a socket handler so failures are reported through the ack instead of crashing the connection. */
function handle<T>(schema: z.ZodType<T>, fn: (socket: AppSocket, payload: T) => Promise<Record<string, unknown> | void>) {
  return (socket: AppSocket) =>
    async (payload: unknown, ack?: Ack) => {
      try {
        const result = await fn(socket, parse(schema, payload));
        ack?.({ ok: true, ...(result ?? {}) });
      } catch (err) {
        ack?.({ ok: false, error: errorMessage(err) });
      }
    };
}

const onSend = handle(sendMessageSchema.extend({ chatId: idParam }), async (socket, { chatId, ...input }) => ({
  message: await sendMessage(chatId, socket.data.userId, input),
}));

const onRead = handle(z.object({ chatId: idParam, messageId: idParam }), async (socket, { chatId, messageId }) => {
  await markRead(chatId, socket.data.userId, messageId);
});

export function createRealtimeGateway(httpServer: HttpServer): AppServer {
  const io: AppServer = new Server(httpServer, {
    path: '/socket.io',
    serveClient: false,
    // Fast dead-connection detection keeps "offline" propagation well under the latency budget.
    pingInterval: 10_000,
    pingTimeout: 5_000,
    maxHttpBufferSize: 64 * 1024,
  });

  io.use(async (socket, next) => {
    const ctx = await resolveSession(readSessionToken(socket.handshake.headers.cookie)).catch(() => null);
    if (!ctx) return next(new Error('unauthorized'));
    socket.data.userId = ctx.userId;
    socket.data.sessionId = ctx.sessionId;
    next();
  });

  io.on('connection', async (socket) => {
    const { userId, sessionId } = socket.data;
    socket.on('activity', (active: unknown) => presence.setActive(userId, socket.id, active === true));
    socket.on('message:send', onSend(socket));
    socket.on('chat:read', onRead(socket));
    socket.on('disconnect', () => presence.disconnect(userId, socket.id));
    presence.connect(userId, socket.id, socket.handshake.auth?.active !== false);

    socket.join([userRoom(userId), sessionRoom(sessionId)]);
    const chats = await query<{ chat_id: number }>(`SELECT chat_id FROM chat_members WHERE user_id = $1`, [userId]).catch(() => []);
    if (socket.connected) socket.join(chats.map((c) => chatRoom(c.chat_id)));
  });

  subscribeToDomainEvents(io);
  return io;
}

function subscribeToDomainEvents(io: AppServer): void {
  eventBus.subscribe('message.created', ({ chatId, message }) => {
    io.to(chatRoom(chatId)).emit('message:new', message);
  });
  eventBus.subscribe('message.updated', ({ chatId, message }) => {
    io.to(chatRoom(chatId)).emit('message:updated', message);
  });
  eventBus.subscribe('message.deleted', ({ chatId, messageId }) => {
    io.to(chatRoom(chatId)).emit('message:deleted', { chatId, messageId });
  });
  eventBus.subscribe('chat.read', ({ chatId, userId, messageId }) => {
    io.to(userRoom(userId)).emit('chat:read', { chatId, messageId });
  });
  eventBus.subscribe('chat.updated', ({ chatId }) => {
    io.to(chatRoom(chatId)).emit('chats:changed');
    io.to(chatRoom(chatId)).emit('room:changed', { chatId });
  });
  eventBus.subscribe('chat.deleted', ({ chatId, memberIds }) => {
    io.in(chatRoom(chatId)).socketsLeave(chatRoom(chatId));
    const users = memberIds.map(userRoom);
    if (!users.length) return;
    io.to(users).emit('chat:removed', { chatId, reason: 'deleted' });
    io.to(users).emit('chats:changed');
  });
  eventBus.subscribe('member.joined', ({ chatId, userId }) => {
    io.in(userRoom(userId)).socketsJoin(chatRoom(chatId));
    io.to(userRoom(userId)).emit('chats:changed');
    io.to(chatRoom(chatId)).emit('members:changed', { chatId });
  });
  eventBus.subscribe('member.removed', ({ chatId, userId, reason }) => {
    io.in(userRoom(userId)).socketsLeave(chatRoom(chatId));
    io.to(userRoom(userId)).emit('chat:removed', { chatId, reason });
    io.to(userRoom(userId)).emit('chats:changed');
    io.to(chatRoom(chatId)).emit('members:changed', { chatId });
  });
  eventBus.subscribe('member.roleChanged', ({ chatId, userId }) => {
    io.to(chatRoom(chatId)).emit('members:changed', { chatId });
    io.to(chatRoom(chatId)).emit('room:changed', { chatId });
    io.to(userRoom(userId)).emit('chats:changed');
  });
  eventBus.subscribe('room.bansChanged', ({ chatId }) => {
    io.to(chatRoom(chatId)).emit('room:bansChanged', { chatId });
  });
  eventBus.subscribe('invitation.created', ({ userId }) => {
    io.to(userRoom(userId)).emit('invitations:changed');
  });
  eventBus.subscribe('contacts.changed', ({ userIds }) => {
    const rooms = userIds.map(userRoom);
    io.to(rooms).emit('contacts:changed');
    io.to(rooms).emit('chats:changed');
  });
  eventBus.subscribe('presence.changed', async ({ userId, status }) => {
    const audience = await presenceAudience(userId);
    io.to([userId, ...audience].map(userRoom)).emit('presence', { userId, status });
  });
  eventBus.subscribe('session.revoked', ({ sessionIds }) => {
    for (const id of sessionIds) {
      io.to(sessionRoom(id)).emit('session:revoked');
      io.in(sessionRoom(id)).disconnectSockets(true);
    }
  });
}
