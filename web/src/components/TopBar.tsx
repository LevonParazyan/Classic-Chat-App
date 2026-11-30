import { useState } from 'react';
import type { DialogState } from '../pages/ChatPage';
import { useAuth } from '../store/auth';
import { useChat } from '../store/chat';
import { Badge } from './common';

export function TopBar({ onOpen }: { onOpen: (d: DialogState) => void }) {
  const user = useAuth((s) => s.user)!;
  const logout = useAuth((s) => s.logout);
  const invitations = useChat((s) => s.invitations.length);
  const requests = useChat((s) => s.contacts?.incoming.length ?? 0);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="topbar">
      <span className="logo">ClassicChat</span>
      <nav>
        <button onClick={() => onOpen({ kind: 'publicRooms' })}>Public Rooms</button>
        <button onClick={() => onOpen({ kind: 'privateRooms' })}>
          Private Rooms <Badge count={invitations} />
        </button>
        <button onClick={() => onOpen({ kind: 'contacts' })}>
          Contacts <Badge count={requests} />
        </button>
        <button onClick={() => onOpen({ kind: 'sessions' })}>Sessions</button>
        <div className="dropdown" onMouseLeave={() => setMenuOpen(false)}>
          <button onClick={() => setMenuOpen((v) => !v)}>{user.username} ▼</button>
          {menuOpen && (
            <div className="dropdown-menu">
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onOpen({ kind: 'profile' });
                }}
              >
                Profile &amp; password
              </button>
            </div>
          )}
        </div>
        <button onClick={() => void logout()}>Sign out</button>
      </nav>
    </header>
  );
}
