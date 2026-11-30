import { create } from 'zustand';
import { api } from '../api/client';
import type { ChatSummary, Contacts, Invitation, Member, Message, PresenceStatus } from '../api/types';

export interface MessagePage {
  items: Message[];
  hasMore: boolean;
  loading: boolean;
}

interface ChatState {
  chats: ChatSummary[];
  contacts: Contacts | null;
  invitations: Invitation[];
  presence: Record<number, PresenceStatus>;
  activeChatId: number | null;
  messages: Record<number, MessagePage>;
  members: Record<number, Member[]>;
  /** Bumped when room settings/roles/bans change so open panels and dialogs refetch. */
  roomVersion: Record<number, number>;
  notice: string | null;

  reset: () => void;
  loadChats: () => Promise<void>;
  loadContacts: () => Promise<void>;
  loadInvitations: () => Promise<void>;
  loadMembers: (chatId: number) => Promise<void>;
  openChat: (chatId: number | null) => void;
  loadOlder: (chatId: number) => Promise<void>;
  markActiveRead: () => void;

  onMessageNew: (message: Message, myUserId: number) => void;
  onMessageUpdated: (message: Message) => void;
  onMessageDeleted: (chatId: number, messageId: number) => void;
  onChatRead: (chatId: number, messageId: number) => void;
  onChatRemoved: (chatId: number, reason: string) => void;
  onPresence: (userId: number, status: PresenceStatus) => void;
  bumpRoom: (chatId: number) => void;
  setNotice: (notice: string | null) => void;
}

const emptyPage: MessagePage = { items: [], hasMore: true, loading: false };

function mergePresence(current: Record<number, PresenceStatus>, entries: Array<{ id: number; status: PresenceStatus }>) {
  const next = { ...current };
  for (const e of entries) next[e.id] = e.status;
  return next;
}

const initial = {
  chats: [],
  contacts: null,
  invitations: [],
  presence: {},
  activeChatId: null,
  messages: {},
  members: {},
  roomVersion: {},
  notice: null,
};

export const useChat = create<ChatState>((set, get) => ({
  ...initial,

  reset: () => set(initial),

  loadChats: async () => {
    const { chats } = await api.chats.list();
    set((s) => ({
      chats,
      presence: mergePresence(s.presence, chats.flatMap((c) => (c.peer ? [c.peer] : []))),
    }));
    const active = get().activeChatId;
    if (active && !chats.some((c) => c.id === active)) set({ activeChatId: null });
  },

  loadContacts: async () => {
    const contacts = await api.contacts.list();
    set((s) => ({ contacts, presence: mergePresence(s.presence, contacts.friends) }));
  },

  loadInvitations: async () => {
    const { invitations } = await api.invitations.list();
    set({ invitations });
  },

  loadMembers: async (chatId) => {
    const { members } = await api.chats.members(chatId);
    set((s) => ({ members: { ...s.members, [chatId]: members }, presence: mergePresence(s.presence, members) }));
  },

  openChat: (chatId) => {
    set({ activeChatId: chatId });
    if (chatId === null) return;
    if (!get().messages[chatId]) {
      set((s) => ({ messages: { ...s.messages, [chatId]: { ...emptyPage } } }));
      void get().loadOlder(chatId);
    } else {
      get().markActiveRead();
    }
    void get().loadMembers(chatId).catch(() => undefined);
  },

  loadOlder: async (chatId) => {
    const page = get().messages[chatId] ?? emptyPage;
    if (page.loading || !page.hasMore) return;
    set((s) => ({ messages: { ...s.messages, [chatId]: { ...page, loading: true } } }));
    try {
      const before = page.items[0]?.id;
      const { messages } = await api.chats.messages(chatId, before);
      set((s) => {
        const current = s.messages[chatId] ?? emptyPage;
        const known = new Set(current.items.map((m) => m.id));
        const items = [...messages.filter((m) => !known.has(m.id)), ...current.items];
        return { messages: { ...s.messages, [chatId]: { items, hasMore: messages.length > 0, loading: false } } };
      });
      if (!before) get().markActiveRead();
    } catch {
      set((s) => ({ messages: { ...s.messages, [chatId]: { ...(s.messages[chatId] ?? emptyPage), loading: false } } }));
    }
  },

  markActiveRead: () => {
    const { activeChatId, chats, messages } = get();
    if (!activeChatId || document.visibilityState !== 'visible') return;
    const chat = chats.find((c) => c.id === activeChatId);
    const lastLoaded = messages[activeChatId]?.items.at(-1)?.id ?? 0;
    const lastId = Math.max(chat?.lastMessageId ?? 0, lastLoaded);
    if (chat && chat.unread > 0) {
      set((s) => ({ chats: s.chats.map((c) => (c.id === activeChatId ? { ...c, unread: 0 } : c)) }));
    }
    if (lastId > 0) void api.chats.markRead(activeChatId, lastId).catch(() => undefined);
  },

  onMessageNew: (message, myUserId) => {
    const { chatId } = message;
    set((s) => {
      const page = s.messages[chatId];
      const messages =
        page && !page.items.some((m) => m.id === message.id)
          ? { ...s.messages, [chatId]: { ...page, items: [...page.items, message] } }
          : s.messages;
      const isActiveAndVisible = s.activeChatId === chatId && document.visibilityState === 'visible';
      const fromMe = message.author?.id === myUserId;
      const chats = s.chats.map((c) =>
        c.id === chatId
          ? { ...c, lastMessageId: Math.max(c.lastMessageId, message.id), unread: isActiveAndVisible || fromMe ? c.unread : c.unread + 1 }
          : c,
      );
      return { messages, chats };
    });
    if (get().activeChatId === chatId) get().markActiveRead();
    if (!get().chats.some((c) => c.id === chatId)) void get().loadChats();
  },

  onMessageUpdated: (message) =>
    set((s) => {
      const page = s.messages[message.chatId];
      if (!page) return {};
      return { messages: { ...s.messages, [message.chatId]: { ...page, items: page.items.map((m) => (m.id === message.id ? message : m)) } } };
    }),

  onMessageDeleted: (chatId, messageId) =>
    set((s) => {
      const page = s.messages[chatId];
      if (!page) return {};
      const items = page.items
        .filter((m) => m.id !== messageId)
        .map((m) => (m.replyTo?.id === messageId ? { ...m, replyTo: { ...m.replyTo, author: null, body: '(deleted message)' } } : m));
      return { messages: { ...s.messages, [chatId]: { ...page, items } } };
    }),

  onChatRead: (chatId, messageId) =>
    set((s) => ({
      chats: s.chats.map((c) => (c.id === chatId && c.lastMessageId <= messageId ? { ...c, unread: 0 } : c)),
    })),

  onChatRemoved: (chatId, reason) =>
    set((s) => {
      const messages = { ...s.messages };
      delete messages[chatId];
      const chat = s.chats.find((c) => c.id === chatId);
      const wasActive = s.activeChatId === chatId;
      const notice =
        wasActive && chat && reason !== 'left'
          ? reason === 'deleted'
            ? `Room "${chat.name}" was deleted.`
            : `You were removed from "${chat.name}".`
          : s.notice;
      return {
        messages,
        chats: s.chats.filter((c) => c.id !== chatId),
        activeChatId: wasActive ? null : s.activeChatId,
        notice,
      };
    }),

  onPresence: (userId, status) => set((s) => ({ presence: { ...s.presence, [userId]: status } })),

  bumpRoom: (chatId) => set((s) => ({ roomVersion: { ...s.roomVersion, [chatId]: (s.roomVersion[chatId] ?? 0) + 1 } })),

  setNotice: (notice) => set({ notice }),
}));
