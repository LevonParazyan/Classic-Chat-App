import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import type { Visibility } from '../../api/types';
import { useChat } from '../../store/chat';
import { ErrorText, Modal, useAction } from '../common';

export function CreateRoomModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('public');
  const { error, busy, run } = useAction();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { chatId } = await api.rooms.create({ name, description, visibility });
      await useChat.getState().loadChats();
      useChat.getState().openChat(chatId);
      onClose();
    });
  };

  return (
    <Modal title="Create room" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label>
          Room name
          <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={64} autoFocus />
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
            <input type="radio" checked={visibility === 'private'} onChange={() => setVisibility('private')} /> Private (invitation only)
          </label>
        </div>
        <ErrorText error={error} />
        <button className="btn primary" disabled={busy}>
          Create
        </button>
      </form>
    </Modal>
  );
}
