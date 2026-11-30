import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { useChat } from '../../store/chat';
import { ErrorText, Modal, StatusDot, useAction } from '../common';

export function ContactsModal({ onClose }: { onClose: () => void }) {
  const contacts = useChat((s) => s.contacts);
  const presence = useChat((s) => s.presence);
  const openChat = useChat((s) => s.openChat);
  const [username, setUsername] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const { error, run } = useAction();

  const refresh = () => useChat.getState().loadContacts();

  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.contacts.request({ username }, message);
      setSent(`Request sent to ${username}`);
      setUsername('');
      setMessage('');
      await refresh();
    });
  };

  const message_ = (userId: number) =>
    run(async () => {
      const { chatId } = await api.chats.openDirect(userId);
      await useChat.getState().loadChats();
      openChat(chatId);
      onClose();
    });

  return (
    <Modal title="Contacts" onClose={onClose} wide>
      <form className="inline-form" onSubmit={send}>
        <input placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        <input placeholder="Optional message" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} />
        <button className="btn primary">Send friend request</button>
      </form>
      {sent && <div className="muted">{sent}</div>}
      <ErrorText error={error} />

      {!!contacts?.incoming.length && (
        <>
          <h4>Incoming requests</h4>
          <ul className="plain rows">
            {contacts.incoming.map((r) => (
              <li key={r.id}>
                <span>
                  <strong>{r.from.username}</strong> {r.message && <span className="muted">“{r.message}”</span>}
                </span>
                <span className="row-actions">
                  <button className="btn primary" onClick={() => void run(() => api.contacts.accept(r.id).then(refresh))}>
                    Accept
                  </button>
                  <button className="btn" onClick={() => void run(() => api.contacts.deleteRequest(r.id).then(refresh))}>
                    Decline
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {!!contacts?.outgoing.length && (
        <>
          <h4>Sent requests</h4>
          <ul className="plain rows">
            {contacts.outgoing.map((r) => (
              <li key={r.id}>
                <span>
                  {r.to.username} <span className="muted">(pending)</span>
                </span>
                <button className="btn" onClick={() => void run(() => api.contacts.deleteRequest(r.id).then(refresh))}>
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4>Friends</h4>
      {!contacts?.friends.length && <p className="muted">No friends yet.</p>}
      <ul className="plain rows">
        {contacts?.friends.map((f) => (
          <li key={f.id}>
            <span>
              <StatusDot status={presence[f.id] ?? f.status} /> {f.username}
            </span>
            <span className="row-actions">
              <button className="btn" onClick={() => void message_(f.id)}>
                Message
              </button>
              <button className="btn" onClick={() => confirm(`Remove ${f.username}?`) && void run(() => api.contacts.removeFriend(f.id).then(refresh))}>
                Remove
              </button>
              <button className="btn danger" onClick={() => confirm(`Ban ${f.username}?`) && void run(() => api.contacts.ban(f.id).then(refresh))}>
                Ban
              </button>
            </span>
          </li>
        ))}
      </ul>

      {!!contacts?.banned.length && (
        <>
          <h4>Banned users</h4>
          <ul className="plain rows">
            {contacts.banned.map((b) => (
              <li key={b.id}>
                <span>{b.username}</span>
                <button className="btn" onClick={() => void run(() => api.contacts.unban(b.id).then(refresh))}>
                  Unban
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
