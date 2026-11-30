/** Pure room-moderation policy (section 2.4.7). Kept free of I/O so it is trivially testable. */
export type Role = 'owner' | 'admin' | 'member';
export type ChatKind = 'room' | 'direct';

export const isModerator = (role: Role) => role === 'owner' || role === 'admin';

/** Owner can ban/remove anyone but themselves; admins can ban/remove regular members only. */
export function canBan(actor: Role, target: Role): boolean {
  if (target === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'admin' && target === 'member';
}

export const canGrantAdmin = (actor: Role, target: Role) => isModerator(actor) && target === 'member';

/** The owner is always an admin and can never lose that status. */
export const canRevokeAdmin = (actor: Role, target: Role) => isModerator(actor) && target === 'admin';

export const canManageBans = (actor: Role) => isModerator(actor);

export const canEditRoom = (actor: Role) => actor === 'owner';

export const canDeleteRoom = (actor: Role) => actor === 'owner';

export function canDeleteMessage(kind: ChatKind, actor: Role, isAuthor: boolean): boolean {
  return isAuthor || (kind === 'room' && isModerator(actor));
}
