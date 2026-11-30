import { useState } from 'react';
import type { Message } from '../api/types';
import { useChat } from '../store/chat';
import { Composer } from './Composer';
import { MessageList } from './MessageList';

export function ChatView({ chatId }: { chatId: number }) {
  const chat = useChat((s) => s.chats.find((c) => c.id === chatId));
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);

  if (!chat) return <div className="welcome muted">Loading chat…</div>;

  return (
    <div className="chat-view">
      <div className="chat-header">
        <h2>{chat.kind === 'room' ? `# ${chat.name}` : `@ ${chat.name}`}</h2>
        {chat.description && <p className="muted">{chat.description}</p>}
      </div>
      <MessageList
        chat={chat}
        onReply={(m) => {
          setEditing(null);
          setReplyTo(m);
        }}
        onEdit={(m) => {
          setReplyTo(null);
          setEditing(m);
        }}
      />
      {chat.canSend ? (
        <Composer chatId={chatId} replyTo={replyTo} editing={editing} onClearReply={() => setReplyTo(null)} onClearEdit={() => setEditing(null)} />
      ) : (
        <div className="composer-frozen">This conversation is read-only: you are no longer contacts or one of you has banned the other.</div>
      )}
    </div>
  );
}
