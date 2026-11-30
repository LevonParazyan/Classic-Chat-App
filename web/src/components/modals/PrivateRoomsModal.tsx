import { api } from '../../api/client';
import { useChat } from '../../store/chat';
import { Badge, ErrorText, Modal, formatTime, useAction } from '../common';

export function PrivateRoomsModal({ onClose }: { onClose: () => void }) {
  const chats = useChat((s) => s.chats);
  const invitations = useChat((s) => s.invitations);
  const openChat = useChat((s) => s.openChat);
  const { error, run } = useAction();
  const privateRooms = chats.filter((c) => c.kind === 'room' && c.visibility === 'private');

  const accept = (chatId: number) =>
    run(async () => {
      await api.invitations.accept(chatId);
      await Promise.all([useChat.getState().loadChats(), useChat.getState().loadInvitations()]);
      openChat(chatId);
      onClose();
    });

  const decline = (chatId: number) =>
    run(async () => {
      await api.invitations.decline(chatId);
      await useChat.getState().loadInvitations();
    });

  return (
    <Modal title="Private rooms" onClose={onClose}>
      <h4>Invitations</h4>
      <ErrorText error={error} />
      {invitations.length === 0 && <p className="muted">No pending invitations.</p>}
      <ul className="plain rows">
        {invitations.map((i) => (
          <li key={i.chatId}>
            <div>
              <strong>🔒 {i.roomName}</strong> <span className="muted">— invited by {i.invitedBy?.username ?? 'unknown'}, {formatTime(i.createdAt)}</span>
              {i.description && <div className="muted small">{i.description}</div>}
            </div>
            <div className="row-actions">
              <button className="btn primary" onClick={() => void accept(i.chatId)}>
                Join
              </button>
              <button className="btn" onClick={() => void decline(i.chatId)}>
                Decline
              </button>
            </div>
          </li>
        ))}
      </ul>
      <h4>My private rooms</h4>
      {privateRooms.length === 0 && <p className="muted">You are not a member of any private room.</p>}
      <ul className="plain rows">
        {privateRooms.map((c) => (
          <li key={c.id}>
            <span>
              🔒 {c.name} <Badge count={c.unread} />
            </span>
            <button
              className="btn"
              onClick={() => {
                openChat(c.id);
                onClose();
              }}
            >
              Open
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
