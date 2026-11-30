import { io, type Socket } from 'socket.io-client';
import type { Message, PresenceStatus } from '../api/types';
import { useAuth } from '../store/auth';
import { useChat } from '../store/chat';

const AFK_AFTER_MS = 60_000;
const ACTIVITY_CHECK_MS = 5_000;

/** Tracks whether the user interacts with *this* tab; the server combines all tabs into one status. */
class ActivityTracker {
  active = true;
  private lastInteraction = Date.now();
  private timer: number | undefined;
  private listener: ((active: boolean) => void) | null = null;

  private readonly onInteraction = () => {
    this.lastInteraction = Date.now();
    if (!this.active) this.setActive(true);
  };

  start(listener: (active: boolean) => void) {
    this.listener = listener;
    this.lastInteraction = Date.now();
    this.active = document.visibilityState === 'visible';
    for (const evt of ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'focus']) {
      window.addEventListener(evt, this.onInteraction, { passive: true });
    }
    document.addEventListener('visibilitychange', this.onVisibility);
    this.timer = window.setInterval(() => {
      if (this.active && Date.now() - this.lastInteraction > AFK_AFTER_MS) this.setActive(false);
    }, ACTIVITY_CHECK_MS);
  }

  stop() {
    for (const evt of ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'focus']) {
      window.removeEventListener(evt, this.onInteraction);
    }
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.clearInterval(this.timer);
    this.listener = null;
  }

  private readonly onVisibility = () => {
    if (document.visibilityState === 'visible') {
      this.onInteraction();
      useChat.getState().markActiveRead();
    }
  };

  private setActive(active: boolean) {
    this.active = active;
    this.listener?.(active);
  }
}

let socket: Socket | null = null;
const tracker = new ActivityTracker();

function refreshAll() {
  const chat = useChat.getState();
  void chat.loadChats().catch(() => undefined);
  void chat.loadContacts().catch(() => undefined);
  void chat.loadInvitations().catch(() => undefined);
}

export function connectRealtime(userId: number) {
  if (socket) return;
  const s = io({ path: '/socket.io', withCredentials: true, auth: (cb) => cb({ active: tracker.active }) });
  socket = s;
  const chat = () => useChat.getState();
  let connectedBefore = false;

  s.on('connect', () => {
    refreshAll();
    if (connectedBefore) {
      // Messages may have been missed while disconnected: drop caches and reload the open chat.
      const active = chat().activeChatId;
      useChat.setState({ messages: {} });
      if (active) chat().openChat(active);
    }
    connectedBefore = true;
  });
  s.on('connect_error', (err) => {
    if (err.message === 'unauthorized') void useAuth.getState().check();
  });
  s.on('disconnect', (reason) => {
    if (reason === 'io server disconnect') {
      void useAuth.getState().check().then(() => {
        if (useAuth.getState().user) s.connect();
      });
    }
  });

  s.on('message:new', (m: Message) => chat().onMessageNew(m, userId));
  s.on('message:updated', (m: Message) => chat().onMessageUpdated(m));
  s.on('message:deleted', (e: { chatId: number; messageId: number }) => chat().onMessageDeleted(e.chatId, e.messageId));
  s.on('chat:read', (e: { chatId: number; messageId: number }) => chat().onChatRead(e.chatId, e.messageId));
  s.on('chat:removed', (e: { chatId: number; reason: string }) => chat().onChatRemoved(e.chatId, e.reason));
  s.on('chats:changed', () => void chat().loadChats().catch(() => undefined));
  s.on('contacts:changed', () => void chat().loadContacts().catch(() => undefined));
  s.on('invitations:changed', () => void chat().loadInvitations().catch(() => undefined));
  s.on('presence', (e: { userId: number; status: PresenceStatus }) => chat().onPresence(e.userId, e.status));
  s.on('members:changed', (e: { chatId: number }) => {
    if (chat().activeChatId === e.chatId) void chat().loadMembers(e.chatId).catch(() => undefined);
    chat().bumpRoom(e.chatId);
  });
  s.on('room:changed', (e: { chatId: number }) => chat().bumpRoom(e.chatId));
  s.on('room:bansChanged', (e: { chatId: number }) => chat().bumpRoom(e.chatId));
  s.on('session:revoked', () => useAuth.getState().setUser(null));

  tracker.start((active) => s.emit('activity', active));
}

export function disconnectRealtime() {
  tracker.stop();
  socket?.disconnect();
  socket = null;
}

export interface SendPayload {
  body: string;
  replyToId?: number | null;
  attachmentIds?: string[];
  clientId?: string;
}

export async function sendMessage(chatId: number, payload: SendPayload): Promise<Message> {
  if (!socket?.connected) throw new Error('Not connected to the server. Retrying...');
  const res = await socket.timeout(10_000).emitWithAck('message:send', { chatId, ...payload });
  if (!res.ok) throw new Error(res.error);
  return res.message as Message;
}
