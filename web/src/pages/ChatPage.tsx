import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChatView } from '../components/ChatView';
import { ContactsModal } from '../components/modals/ContactsModal';
import { CreateRoomModal } from '../components/modals/CreateRoomModal';
import { ManageRoomModal } from '../components/modals/ManageRoomModal';
import { PrivateRoomsModal } from '../components/modals/PrivateRoomsModal';
import { ProfileModal } from '../components/modals/ProfileModal';
import { PublicRoomsModal } from '../components/modals/PublicRoomsModal';
import { SessionsModal } from '../components/modals/SessionsModal';
import { SidePanel } from '../components/SidePanel';
import { Sidebar } from '../components/Sidebar';
import { TopBar } from '../components/TopBar';
import { connectRealtime, disconnectRealtime } from '../realtime/socket';
import { useAuth } from '../store/auth';
import { useChat } from '../store/chat';

export type DialogState =
  | { kind: 'publicRooms' }
  | { kind: 'privateRooms' }
  | { kind: 'contacts' }
  | { kind: 'sessions' }
  | { kind: 'profile' }
  | { kind: 'createRoom' }
  | { kind: 'manageRoom'; chatId: number; tab?: string };

export function ChatPage() {
  const user = useAuth((s) => s.user)!;
  const activeChatId = useChat((s) => s.activeChatId);
  const chats = useChat((s) => s.chats);
  const notice = useChat((s) => s.notice);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    connectRealtime(user.id);
    const match = /^\/c\/(\d+)/.exec(window.location.pathname);
    if (match) useChat.getState().openChat(Number(match[1]));
    return () => {
      disconnectRealtime();
      useChat.getState().reset();
    };
  }, [user.id]);

  useEffect(() => {
    const target = activeChatId ? `/c/${activeChatId}` : '/';
    if (location.pathname !== target) navigate(target, { replace: true });
  }, [activeChatId, location.pathname, navigate]);

  const totalUnread = chats.reduce((sum, c) => sum + c.unread, 0);
  useEffect(() => {
    document.title = totalUnread ? `(${totalUnread}) ClassicChat` : 'ClassicChat';
  }, [totalUnread]);

  const close = () => setDialog(null);

  return (
    <div className="app">
      <TopBar onOpen={setDialog} />
      {notice && (
        <div className="notice" onClick={() => useChat.getState().setNotice(null)}>
          {notice} <span className="notice-close">×</span>
        </div>
      )}
      <div className="layout">
        <Sidebar onOpen={setDialog} />
        <main className="main-chat">{activeChatId ? <ChatView key={activeChatId} chatId={activeChatId} /> : <Welcome onOpen={setDialog} />}</main>
        {activeChatId && <SidePanel chatId={activeChatId} onOpen={setDialog} />}
      </div>

      {dialog?.kind === 'publicRooms' && <PublicRoomsModal onClose={close} />}
      {dialog?.kind === 'privateRooms' && <PrivateRoomsModal onClose={close} />}
      {dialog?.kind === 'contacts' && <ContactsModal onClose={close} />}
      {dialog?.kind === 'sessions' && <SessionsModal onClose={close} />}
      {dialog?.kind === 'profile' && <ProfileModal onClose={close} />}
      {dialog?.kind === 'createRoom' && <CreateRoomModal onClose={close} />}
      {dialog?.kind === 'manageRoom' && <ManageRoomModal chatId={dialog.chatId} initialTab={dialog.tab} onClose={close} />}
    </div>
  );
}

function Welcome({ onOpen }: { onOpen: (d: DialogState) => void }) {
  return (
    <div className="welcome">
      <h2>Welcome to ClassicChat</h2>
      <p>Pick a room or a contact on the left, or:</p>
      <p>
        <button className="btn" onClick={() => onOpen({ kind: 'publicRooms' })}>
          Browse public rooms
        </button>{' '}
        <button className="btn" onClick={() => onOpen({ kind: 'createRoom' })}>
          Create a room
        </button>{' '}
        <button className="btn" onClick={() => onOpen({ kind: 'contacts' })}>
          Add contacts
        </button>
      </p>
    </div>
  );
}
