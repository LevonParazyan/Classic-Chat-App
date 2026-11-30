import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ChatSummary, Member, RoomDetails } from '../api/types';
import type { DialogState } from '../pages/ChatPage';
import { useAuth } from '../store/auth';
import { useChat } from '../store/chat';
import { StatusDot, statusLabel } from './common';

export function SidePanel({ chatId, onOpen }: { chatId: number; onOpen: (d: DialogState) => void }) {
  const chat = useChat((s) => s.chats.find((c) => c.id === chatId));
  if (!chat) return null;
  return <aside className="side-panel">{chat.kind === 'room' ? <RoomPanel key={chat.id} chat={chat} onOpen={onOpen} /> : <DirectPanel chat={chat} />}</aside>;
}

function RoomPanel({ chat, onOpen }: { chat: ChatSummary; onOpen: (d: DialogState) => void }) {
  const members = useChat((s) => s.members[chat.id]);
  const presence = useChat((s) => s.presence);
  const version = useChat((s) => s.roomVersion[chat.id] ?? 0);
  const [room, setRoom] = useState<RoomDetails | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.rooms
      .details(chat.id)
      .then((r) => !cancelled && setRoom(r.room))
      .catch(() => !cancelled && setRoom(null));
    return () => {
      cancelled = true;
    };
  }, [chat.id, version]);

  const isModerator = chat.role === 'owner' || chat.role === 'admin';
  const leave = async () => {
    if (!confirm(`Leave room "${chat.name}"?`)) return;
    await api.rooms.leave(chat.id).catch((err) => alert((err as Error).message));
  };

  return (
    <>
      <section className="panel-section">
        <h4>Room info</h4>
        <div>{chat.visibility === 'public' ? 'Public room' : 'Private room'}</div>
        {room && (
          <>
            <div>Owner: {room.owner?.username ?? '—'}</div>
            <div>Admins:</div>
            <ul className="plain">
              {room.admins.map((a) => (
                <li key={a.id}>- {a.username}</li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="panel-section grow">
        <h4>Members ({members?.length ?? chat.memberCount})</h4>
        <ul className="member-list">
          {(members ?? []).map((m) => (
            <li key={m.id}>
              <button className="member" onClick={() => setMenuFor(menuFor === m.id ? null : m.id)} title={statusLabel(presence[m.id] ?? m.status)}>
                <StatusDot status={presence[m.id] ?? m.status} /> {m.username}
                {m.role !== 'member' && <span className="role-tag">{m.role}</span>}
                {(presence[m.id] ?? m.status) === 'afk' && <span className="muted"> (AFK)</span>}
              </button>
              {menuFor === m.id && <MemberMenu chat={chat} member={m} onDone={() => setMenuFor(null)} />}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel-actions">
        <button className="btn block" onClick={() => onOpen({ kind: 'manageRoom', chatId: chat.id, tab: 'invitations' })}>
          Invite user
        </button>
        {isModerator && (
          <button className="btn block" onClick={() => onOpen({ kind: 'manageRoom', chatId: chat.id })}>
            Manage room
          </button>
        )}
        {chat.role !== 'owner' && (
          <button className="btn block" onClick={() => void leave()}>
            Leave room
          </button>
        )}
      </section>
    </>
  );
}

function MemberMenu({ chat, member, onDone }: { chat: ChatSummary; member: Member; onDone: () => void }) {
  const me = useAuth((s) => s.user)!;
  const contacts = useChat((s) => s.contacts);
  const openChat = useChat((s) => s.openChat);
  const [info, setInfo] = useState<string | null>(null);
  if (member.id === me.id) return <div className="member-menu muted">This is you</div>;

  const isFriend = contacts?.friends.some((f) => f.id === member.id);
  const isModerator = chat.role === 'owner' || chat.role === 'admin';
  const canBan = chat.role === 'owner' ? member.role !== 'owner' : chat.role === 'admin' && member.role === 'member';

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) setInfo(done);
      else onDone();
    } catch (err) {
      setInfo((err as Error).message);
    }
  };

  return (
    <div className="member-menu">
      {isFriend ? (
        <button
          onClick={() =>
            void act(async () => {
              const { chatId } = await api.chats.openDirect(member.id);
              await useChat.getState().loadChats();
              openChat(chatId);
            })
          }
        >
          Send message
        </button>
      ) : (
        <button onClick={() => void act(() => api.contacts.request({ userId: member.id }), 'Friend request sent')}>Add friend</button>
      )}
      {isModerator && member.role === 'member' && <button onClick={() => void act(() => api.rooms.makeAdmin(chat.id, member.id))}>Make admin</button>}
      {isModerator && member.role === 'admin' && <button onClick={() => void act(() => api.rooms.removeAdmin(chat.id, member.id))}>Remove admin</button>}
      {canBan && (
        <button
          className="danger"
          onClick={() => confirm(`Remove ${member.username} from the room? They will be banned until unbanned.`) && void act(() => api.rooms.ban(chat.id, member.id))}
        >
          Remove / ban from room
        </button>
      )}
      {info && <div className="muted small">{info}</div>}
    </div>
  );
}

function DirectPanel({ chat }: { chat: ChatSummary }) {
  const presence = useChat((s) => s.presence);
  const contacts = useChat((s) => s.contacts);
  const peer = chat.peer;
  if (!peer) return <div className="panel-section">This user no longer exists.</div>;
  const status = presence[peer.id] ?? peer.status;
  const isFriend = contacts?.friends.some((f) => f.id === peer.id);
  const iBanned = contacts?.banned.some((b) => b.id === peer.id);

  const run = (fn: () => Promise<unknown>) => void fn().catch((err) => alert((err as Error).message));

  return (
    <>
      <section className="panel-section">
        <h4>Personal chat</h4>
        <div className="peer">
          <StatusDot status={status} /> <strong>{peer.username}</strong> <span className="muted">({statusLabel(status)})</span>
        </div>
        {!chat.canSend && <p className="muted">Read-only conversation.</p>}
      </section>
      <section className="panel-actions">
        {isFriend && (
          <button className="btn block" onClick={() => confirm(`Remove ${peer.username} from contacts?`) && run(() => api.contacts.removeFriend(peer.id))}>
            Remove from contacts
          </button>
        )}
        {!isFriend && !iBanned && (
          <button className="btn block" onClick={() => run(() => api.contacts.request({ userId: peer.id }))}>
            Send friend request
          </button>
        )}
        {iBanned ? (
          <button className="btn block" onClick={() => run(() => api.contacts.unban(peer.id))}>
            Unban user
          </button>
        ) : (
          <button className="btn block danger" onClick={() => confirm(`Ban ${peer.username}? They will not be able to contact you.`) && run(() => api.contacts.ban(peer.id))}>
            Ban user
          </button>
        )}
      </section>
    </>
  );
}
