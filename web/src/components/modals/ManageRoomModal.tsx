import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import type { Member, RoomBan, RoomDetails, Visibility } from '../../api/types';
import { useAuth } from '../../store/auth';
import { useChat } from '../../store/chat';
import { ErrorText, Modal, formatTime, statusLabel, useAction } from '../common';

type Tab = 'members' | 'admins' | 'banned' | 'invitations' | 'settings';
const TAB_LABEL: Record<Tab, string> = { members: 'Members', admins: 'Admins', banned: 'Banned users', invitations: 'Invitations', settings: 'Settings' };

export function ManageRoomModal({ chatId, initialTab, onClose }: { chatId: number; initialTab?: string; onClose: () => void }) {
  const chat = useChat((s) => s.chats.find((c) => c.id === chatId));
  const version = useChat((s) => s.roomVersion[chatId] ?? 0);
  const [room, setRoom] = useState<RoomDetails | null>(null);
  const isModerator = chat?.role === 'owner' || chat?.role === 'admin';
  const tabs: Tab[] = isModerator ? ['members', 'admins', 'banned', 'invitations', ...(chat?.role === 'owner' ? (['settings'] as Tab[]) : [])] : ['invitations'];
  const [tab, setTab] = useState<Tab>(tabs.includes(initialTab as Tab) ? (initialTab as Tab) : tabs[0]);

  // Keep the latest onClose without making it an effect dependency (parents pass a new function each render).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let cancelled = false;
    api.rooms
      .details(chatId)
      .then((r) => !cancelled && setRoom(r.room))
      .catch(() => !cancelled && onCloseRef.current());
    return () => {
      cancelled = true;
    };
  }, [chatId, version]);

  if (!chat) return null;

  return (
    <Modal title={`Manage room: #${chat.name}`} onClose={onClose} wide>
      <div className="tabs">
        {tabs.map((t) => (
          <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>
      <div className="tab-body">
        {tab === 'members' && <MembersTab chatId={chatId} />}
        {tab === 'admins' && room && <AdminsTab chatId={chatId} room={room} />}
        {tab === 'banned' && <BannedTab chatId={chatId} version={version} />}
        {tab === 'invitations' && <InvitationsTab chatId={chatId} />}
        {tab === 'settings' && room && <SettingsTab room={room} onDeleted={onClose} />}
      </div>
    </Modal>
  );
}

function canBan(actor: string | undefined, target: Member['role']) {
  if (target === 'owner') return false;
  return actor === 'owner' || (actor === 'admin' && target === 'member');
}

function MembersTab({ chatId }: { chatId: number }) {
  const chat = useChat((s) => s.chats.find((c) => c.id === chatId))!;
  const members = useChat((s) => s.members[chatId]) ?? [];
  const presence = useChat((s) => s.presence);
  const me = useAuth((s) => s.user)!;
  const [q, setQ] = useState('');
  const { error, run } = useAction();

  useEffect(() => {
    void useChat.getState().loadMembers(chatId);
  }, [chatId]);

  const visible = members.filter((m) => m.username.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <>
      <input className="block" placeholder="Search member" value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorText error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>Username</th>
            <th>Status</th>
            <th>Role</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((m) => (
            <tr key={m.id}>
              <td>{m.username}</td>
              <td>{statusLabel(presence[m.id] ?? m.status)}</td>
              <td className="capitalize">{m.role}</td>
              <td className="row-actions">
                {m.id === me.id && '—'}
                {m.id !== me.id && m.role === 'member' && (
                  <button className="btn" onClick={() => void run(() => api.rooms.makeAdmin(chatId, m.id))}>
                    Make admin
                  </button>
                )}
                {m.id !== me.id && m.role === 'admin' && (
                  <button className="btn" onClick={() => void run(() => api.rooms.removeAdmin(chatId, m.id))}>
                    Remove admin
                  </button>
                )}
                {m.id !== me.id && canBan(chat.role, m.role) && (
                  <>
                    <button className="btn danger" onClick={() => void run(() => api.rooms.ban(chatId, m.id))}>
                      Ban
                    </button>
                    <button className="btn" onClick={() => void run(() => api.rooms.ban(chatId, m.id))} title="Removal also bans the user until unbanned">
                      Remove from room
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function AdminsTab({ chatId, room }: { chatId: number; room: RoomDetails }) {
  const { error, run } = useAction();
  return (
    <>
      <p>Current admins: {room.admins.map((a) => a.username).join(', ')}</p>
      <ErrorText error={error} />
      <ul className="plain rows">
        {room.admins.map((a) => (
          <li key={a.id}>
            <span>{a.username}</span>
            {a.id === room.owner?.id ? (
              <span className="muted">owner (cannot lose admin rights)</span>
            ) : (
              <button className="btn" onClick={() => void run(() => api.rooms.removeAdmin(chatId, a.id))}>
                Remove admin
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">Grant admin rights from the Members tab.</p>
    </>
  );
}

function BannedTab({ chatId, version }: { chatId: number; version: number }) {
  const [bans, setBans] = useState<RoomBan[]>([]);
  const { error, run } = useAction();

  useEffect(() => {
    api.rooms
      .bans(chatId)
      .then((r) => setBans(r.bans))
      .catch(() => setBans([]));
  }, [chatId, version]);

  return (
    <>
      <ErrorText error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>Username</th>
            <th>Banned by</th>
            <th>Date/time</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {bans.map((b) => (
            <tr key={b.user.id}>
              <td>{b.user.username}</td>
              <td>{b.bannedBy?.username ?? '—'}</td>
              <td>{formatTime(b.createdAt)}</td>
              <td>
                <button className="btn" onClick={() => void run(() => api.rooms.unban(chatId, b.user.id))}>
                  Unban
                </button>
              </td>
            </tr>
          ))}
          {!bans.length && (
            <tr>
              <td colSpan={4} className="muted">
                Nobody is banned.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

function InvitationsTab({ chatId }: { chatId: number }) {
  const [username, setUsername] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const { error, busy, run } = useAction();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.rooms.invite(chatId, username);
      setSent(`Invitation sent to ${username}`);
      setUsername('');
    });
  };

  return (
    <form className="inline-form" onSubmit={submit}>
      <input placeholder="Invite by username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
      <button className="btn primary" disabled={busy}>
        Send invite
      </button>
      <ErrorText error={error} />
      {sent && <div className="muted">{sent}</div>}
    </form>
  );
}

function SettingsTab({ room, onDeleted }: { room: RoomDetails; onDeleted: () => void }) {
  const [name, setName] = useState(room.name);
  const [description, setDescription] = useState(room.description);
  const [visibility, setVisibility] = useState<Visibility>(room.visibility);
  const [saved, setSaved] = useState(false);
  const { error, busy, run } = useAction();

  const save = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    void run(async () => {
      await api.rooms.update(room.id, { name, description, visibility });
      setSaved(true);
    });
  };

  const remove = () => {
    if (!confirm(`Delete room "${room.name}"? All messages and files will be permanently deleted.`)) return;
    void run(async () => {
      await api.rooms.remove(room.id);
      onDeleted();
    });
  };

  return (
    <form className="stack" onSubmit={save}>
      <label>
        Room name
        <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={64} />
      </label>
      <label>
        Description
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} />
      </label>
      <div>
        Visibility:{' '}
        <label className="radio">
          <input type="radio" checked={visibility === 'public'} onChange={() => setVisibility('public')} /> Public
        </label>
        <label className="radio">
          <input type="radio" checked={visibility === 'private'} onChange={() => setVisibility('private')} /> Private
        </label>
      </div>
      <ErrorText error={error} />
      {saved && <div className="muted">Saved.</div>}
      <div className="split">
        <button className="btn primary" disabled={busy}>
          Save changes
        </button>
        <button type="button" className="btn danger" onClick={remove} disabled={busy}>
          Delete room
        </button>
      </div>
    </form>
  );
}
