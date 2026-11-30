import type {
  Attachment,
  CatalogEntry,
  ChatSummary,
  Contacts,
  Invitation,
  Member,
  Message,
  RoomBan,
  RoomDetails,
  Session,
  User,
  Visibility,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler;
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/')) unauthorizedHandler?.();
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

const get = <T>(url: string) => request<T>('GET', url);
const post = <T = void>(url: string, body?: unknown) => request<T>('POST', url, body ?? {});
const put = <T = void>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {});
const patch = <T = void>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {});
const del = <T = void>(url: string, body?: unknown) => request<T>('DELETE', url, body);

export interface RoomInput {
  name: string;
  description: string;
  visibility: Visibility;
}

export const api = {
  auth: {
    me: () => get<{ user: User }>('/auth/me'),
    login: (email: string, password: string, remember: boolean) => post<{ user: User }>('/auth/login', { email, password, remember }),
    register: (email: string, username: string, password: string) => post<{ user: User }>('/auth/register', { email, username, password }),
    logout: () => post('/auth/logout'),
    forgotPassword: (email: string) => post('/auth/forgot-password', { email }),
    resetPassword: (token: string, password: string) => post('/auth/reset-password', { token, password }),
    changePassword: (currentPassword: string, newPassword: string) => post('/auth/change-password', { currentPassword, newPassword }),
    deleteAccount: (password: string) => del('/auth/account', { password }),
  },
  sessions: {
    list: () => get<{ sessions: Session[] }>('/sessions'),
    revoke: (id: string) => del(`/sessions/${id}`),
  },
  contacts: {
    list: () => get<Contacts>('/contacts'),
    request: (target: { username?: string; userId?: number }, message = '') => post('/contacts/requests', { ...target, message }),
    accept: (requestId: number) => post(`/contacts/requests/${requestId}/accept`),
    deleteRequest: (requestId: number) => del(`/contacts/requests/${requestId}`),
    removeFriend: (userId: number) => del(`/contacts/friends/${userId}`),
    ban: (userId: number) => post(`/contacts/bans/${userId}`),
    unban: (userId: number) => del(`/contacts/bans/${userId}`),
  },
  chats: {
    list: () => get<{ chats: ChatSummary[] }>('/chats'),
    members: (chatId: number) => get<{ members: Member[] }>(`/chats/${chatId}/members`),
    markRead: (chatId: number, messageId: number) => post(`/chats/${chatId}/read`, { messageId }),
    openDirect: (userId: number) => post<{ chatId: number }>(`/chats/direct/${userId}`),
    messages: (chatId: number, before?: number) =>
      get<{ messages: Message[] }>(`/chats/${chatId}/messages${before ? `?before=${before}` : ''}`),
    upload: (chatId: number, file: File, comment: string) => {
      const form = new FormData();
      form.append('comment', comment);
      form.append('file', file, file.name);
      return request<{ attachment: Attachment }>('POST', `/chats/${chatId}/attachments`, form);
    },
    discardUpload: (attachmentId: string) => del(`/attachments/${attachmentId}`),
  },
  messages: {
    edit: (messageId: number, body: string) => patch<{ message: Message }>(`/messages/${messageId}`, { body }),
    remove: (messageId: number) => del(`/messages/${messageId}`),
  },
  rooms: {
    catalog: (q: string) => get<{ rooms: CatalogEntry[] }>(`/rooms/public?q=${encodeURIComponent(q)}`),
    create: (input: RoomInput) => post<{ chatId: number }>('/rooms', input),
    details: (chatId: number) => get<{ room: RoomDetails }>(`/rooms/${chatId}`),
    update: (chatId: number, input: RoomInput) => put(`/rooms/${chatId}`, input),
    remove: (chatId: number) => del(`/rooms/${chatId}`),
    join: (chatId: number) => post(`/rooms/${chatId}/join`),
    leave: (chatId: number) => post(`/rooms/${chatId}/leave`),
    makeAdmin: (chatId: number, userId: number) => put(`/rooms/${chatId}/admins/${userId}`),
    removeAdmin: (chatId: number, userId: number) => del(`/rooms/${chatId}/admins/${userId}`),
    bans: (chatId: number) => get<{ bans: RoomBan[] }>(`/rooms/${chatId}/bans`),
    ban: (chatId: number, userId: number) => put(`/rooms/${chatId}/bans/${userId}`),
    unban: (chatId: number, userId: number) => del(`/rooms/${chatId}/bans/${userId}`),
    invite: (chatId: number, username: string) => post(`/rooms/${chatId}/invitations`, { username }),
  },
  invitations: {
    list: () => get<{ invitations: Invitation[] }>('/invitations'),
    accept: (chatId: number) => post(`/invitations/${chatId}/accept`),
    decline: (chatId: number) => del(`/invitations/${chatId}`),
  },
  attachmentUrl: (id: string, inline = false) => `/api/attachments/${id}${inline ? '?inline=1' : ''}`,
};
