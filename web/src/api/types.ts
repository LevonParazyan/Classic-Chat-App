export type PresenceStatus = 'online' | 'afk' | 'offline';
export type Role = 'owner' | 'admin' | 'member';
export type ChatKind = 'room' | 'direct';
export type Visibility = 'public' | 'private';

export interface User {
  id: number;
  username: string;
  email: string;
}

export interface UserRef {
  id: number;
  username: string;
}

export interface ChatSummary {
  id: number;
  kind: ChatKind;
  name: string;
  description: string;
  visibility: Visibility | null;
  role: Role;
  unread: number;
  memberCount: number;
  lastMessageId: number;
  peer: (UserRef & { status: PresenceStatus }) | null;
  canSend: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  comment: string;
}

export interface Message {
  id: number;
  chatId: number;
  author: UserRef | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  replyTo: { id: number; author: string | null; body: string } | null;
  attachments: Attachment[];
}

export interface Member extends UserRef {
  role: Role;
  status: PresenceStatus;
}

export interface RoomDetails {
  id: number;
  name: string;
  description: string;
  visibility: Visibility;
  owner: UserRef | null;
  admins: UserRef[];
  myRole: Role;
}

export interface CatalogEntry {
  id: number;
  name: string;
  description: string;
  memberCount: number;
  joined: boolean;
  banned: boolean;
}

export interface RoomBan {
  user: UserRef;
  bannedBy: UserRef | null;
  createdAt: string;
}

export interface Invitation {
  chatId: number;
  roomName: string;
  description: string;
  invitedBy: UserRef | null;
  createdAt: string;
}

export interface Contacts {
  friends: Array<UserRef & { status: PresenceStatus; directChatId: number | null }>;
  incoming: Array<{ id: number; from: UserRef; message: string; createdAt: string }>;
  outgoing: Array<{ id: number; to: UserRef; message: string; createdAt: string }>;
  banned: UserRef[];
}

export interface Session {
  id: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}
