import { useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { DialogState } from '../pages/ChatPage';
import { useChat } from '../store/chat';
import { Badge, StatusDot } from './common';

function Section({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className="side-section">
      <button className="side-section-title" onClick={onToggle}>
        {open ? '▾' : '▸'} {title}
      </button>
      {open && <ul className="side-list">{children}</ul>}
    </section>
  );
}

export function Sidebar({ onOpen }: { onOpen: (d: DialogState) => void }) {
  const chats = useChat((s) => s.chats);
  const contacts = useChat((s) => s.contacts);
  const presence = useChat((s) => s.presence);
  const activeChatId = useChat((s) => s.activeChatId);
  const openChat = useChat((s) => s.openChat);
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState({ public: true, private: true, contacts: true });

  const q = filter.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);
  const rooms = chats.filter((c) => c.kind === 'room' && match(c.name));
  const publicRooms = rooms.filter((c) => c.visibility === 'public');
  const privateRooms = rooms.filter((c) => c.visibility === 'private');
  const directByPeer = new Map(chats.filter((c) => c.kind === 'direct' && c.peer).map((c) => [c.peer!.id, c]));
  const friends = (contacts?.friends ?? []).filter((f) => match(f.username));
  // Frozen dialogs with ex-friends stay reachable so their history remains readable.
  const formerContacts = chats.filter((c) => c.kind === 'direct' && c.peer && !contacts?.friends.some((f) => f.id === c.peer!.id) && match(c.name));

  const openContact = async (userId: number) => {
    const existing = directByPeer.get(userId);
    if (existing) return openChat(existing.id);
    const { chatId } = await api.chats.openDirect(userId);
    await useChat.getState().loadChats();
    openChat(chatId);
  };

  // Accordion behaviour: inside a chat the lists compact so the conversation gets the space.
  const compact = activeChatId !== null;
  if (collapsed) {
    return (
      <aside className="sidebar collapsed">
        <button className="icon-btn" onClick={() => setCollapsed(false)} title="Expand">
          »
        </button>
      </aside>
    );
  }

  return (
    <aside className={`sidebar${compact ? ' compact' : ''}`}>
      <div className="sidebar-top">
        <input placeholder="Search…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="icon-btn" onClick={() => setCollapsed(true)} title="Collapse">
          «
        </button>
      </div>
      <div className="sidebar-scroll">
        <h4 className="side-heading">ROOMS</h4>
        <Section title={`Public Rooms (${publicRooms.length})`} open={open.public} onToggle={() => setOpen({ ...open, public: !open.public })}>
          {publicRooms.map((c) => (
            <li key={c.id} className={c.id === activeChatId ? 'active' : ''} onClick={() => openChat(c.id)}>
              <span className="side-name"># {c.name}</span>
              <Badge count={c.unread} />
            </li>
          ))}
          {!publicRooms.length && <li className="muted">No rooms joined</li>}
        </Section>
        <Section title={`Private Rooms (${privateRooms.length})`} open={open.private} onToggle={() => setOpen({ ...open, private: !open.private })}>
          {privateRooms.map((c) => (
            <li key={c.id} className={c.id === activeChatId ? 'active' : ''} onClick={() => openChat(c.id)}>
              <span className="side-name">🔒 {c.name}</span>
              <Badge count={c.unread} />
            </li>
          ))}
          {!privateRooms.length && <li className="muted">None</li>}
        </Section>
        <h4 className="side-heading">CONTACTS</h4>
        <Section title={`Friends (${friends.length})`} open={open.contacts} onToggle={() => setOpen({ ...open, contacts: !open.contacts })}>
          {friends.map((f) => {
            const dm = directByPeer.get(f.id);
            return (
              <li key={f.id} className={dm && dm.id === activeChatId ? 'active' : ''} onClick={() => void openContact(f.id)}>
                <StatusDot status={presence[f.id] ?? f.status} />
                <span className="side-name">{f.username}</span>
                <Badge count={dm?.unread ?? 0} />
              </li>
            );
          })}
          {formerContacts.map((c) => (
            <li key={c.id} className={`former${c.id === activeChatId ? ' active' : ''}`} onClick={() => openChat(c.id)} title="Read-only conversation">
              <StatusDot status={presence[c.peer!.id] ?? c.peer!.status} />
              <span className="side-name">{c.name}</span>
              <Badge count={c.unread} />
            </li>
          ))}
          {!friends.length && !formerContacts.length && <li className="muted">No contacts yet</li>}
        </Section>
      </div>
      <button className="btn primary block" onClick={() => onOpen({ kind: 'createRoom' })}>
        Create room
      </button>
      <button className="btn primary block" onClick={() => onOpen({ kind: 'contacts' })}>
        Add friend
      </button>
    </aside>
  );
}
