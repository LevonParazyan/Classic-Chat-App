import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { CatalogEntry } from '../../api/types';
import { useChat } from '../../store/chat';
import { ErrorText, Modal, useAction } from '../common';

export function PublicRoomsModal({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [rooms, setRooms] = useState<CatalogEntry[] | null>(null);
  const { error, run } = useAction();
  const openChat = useChat((s) => s.openChat);

  useEffect(() => {
    const t = setTimeout(() => {
      api.rooms
        .catalog(q)
        .then((r) => setRooms(r.rooms))
        .catch(() => setRooms([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const join = (room: CatalogEntry) =>
    run(async () => {
      if (!room.joined) await api.rooms.join(room.id);
      await useChat.getState().loadChats();
      openChat(room.id);
      onClose();
    });

  return (
    <Modal title="Public rooms" onClose={onClose} wide>
      <input className="block" placeholder="Search rooms by name or description…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ErrorText error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>Room</th>
            <th>Description</th>
            <th>Members</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rooms?.map((r) => (
            <tr key={r.id}>
              <td># {r.name}</td>
              <td className="muted">{r.description}</td>
              <td>{r.memberCount}</td>
              <td>
                {r.banned ? (
                  <span className="muted">banned</span>
                ) : (
                  <button className="btn" onClick={() => void join(r)}>
                    {r.joined ? 'Open' : 'Join'}
                  </button>
                )}
              </td>
            </tr>
          ))}
          {rooms && !rooms.length && (
            <tr>
              <td colSpan={4} className="muted">
                No rooms found
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Modal>
  );
}
