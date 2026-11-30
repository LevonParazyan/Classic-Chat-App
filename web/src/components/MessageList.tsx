import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { ChatSummary, Message } from '../api/types';
import { useAuth } from '../store/auth';
import { useChat } from '../store/chat';
import { formatSize, formatTime } from './common';

const BOTTOM_THRESHOLD_PX = 60;
const TOP_LOAD_THRESHOLD_PX = 120;

interface Props {
  chat: ChatSummary;
  onReply: (m: Message) => void;
  onEdit: (m: Message) => void;
}

export function MessageList({ chat, onReply, onEdit }: Props) {
  const page = useChat((s) => s.messages[chat.id]);
  const loadOlder = useChat((s) => s.loadOlder);
  const me = useAuth((s) => s.user)!;
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevFirstId = useRef<number | undefined>(undefined);
  const prevHeight = useRef(0);
  const [newBelow, setNewBelow] = useState(false);

  const items = page?.items ?? [];
  const firstId = items[0]?.id;
  const lastId = items.at(-1)?.id;
  const isModerator = chat.kind === 'room' && (chat.role === 'owner' || chat.role === 'admin');

  // Keep the viewport stable when older history is prepended; follow new messages only if already at the bottom.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prepended = prevFirstId.current !== undefined && firstId !== prevFirstId.current && prevHeight.current > 0;
    if (prepended) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    } else if (lastId !== undefined) {
      setNewBelow(true);
    }
    prevFirstId.current = firstId;
    prevHeight.current = el.scrollHeight;
  }, [firstId, lastId, items.length]);

  // If the first page does not fill the viewport, keep loading until it does (or history ends).
  useEffect(() => {
    const el = ref.current;
    if (el && page && !page.loading && page.hasMore && el.scrollHeight <= el.clientHeight) void loadOlder(chat.id);
  }, [page, chat.id, loadOlder]);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_THRESHOLD_PX;
    if (atBottom.current) setNewBelow(false);
    prevHeight.current = el.scrollHeight;
    if (el.scrollTop < TOP_LOAD_THRESHOLD_PX) void loadOlder(chat.id);
  }, [chat.id, loadOlder]);

  const scrollToBottom = () => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
    setNewBelow(false);
  };

  const remove = async (m: Message) => {
    if (!confirm('Delete this message?')) return;
    await api.messages.remove(m.id).catch((err) => alert((err as Error).message));
  };

  return (
    <div className="message-area">
      <div className="message-list" ref={ref} onScroll={onScroll}>
        {page?.loading && <div className="history-marker">Loading older messages…</div>}
        {page && !page.hasMore && <div className="history-marker">— beginning of conversation —</div>}
        {items.map((m) => (
          <MessageItem
            key={m.id}
            message={m}
            mine={m.author?.id === me.id}
            canDelete={m.author?.id === me.id || isModerator}
            canEdit={m.author?.id === me.id && chat.canSend}
            canReply={chat.canSend}
            onReply={onReply}
            onEdit={onEdit}
            onDelete={remove}
          />
        ))}
      </div>
      {newBelow && (
        <button className="new-below" onClick={scrollToBottom}>
          ↓ New messages
        </button>
      )}
    </div>
  );
}

interface ItemProps {
  message: Message;
  mine: boolean;
  canDelete: boolean;
  canEdit: boolean;
  canReply: boolean;
  onReply: (m: Message) => void;
  onEdit: (m: Message) => void;
  onDelete: (m: Message) => void;
}

const MessageItem = memo(function MessageItem({ message: m, mine, canDelete, canEdit, canReply, onReply, onEdit, onDelete }: ItemProps) {
  return (
    <div className={`message${mine ? ' mine' : ''}`}>
      <div className="message-line">
        <span className="message-time">[{formatTime(m.createdAt)}]</span>{' '}
        <span className="message-author">{m.author ? m.author.username : 'deleted user'}:</span>
        <div className="message-actions">
          {canReply && <button onClick={() => onReply(m)}>Reply</button>}
          {canEdit && <button onClick={() => onEdit(m)}>Edit</button>}
          {canDelete && <button onClick={() => onDelete(m)}>Delete</button>}
        </div>
      </div>
      {m.replyTo && (
        <blockquote className="message-quote">
          <strong>{m.replyTo.author ?? 'unknown'}:</strong> {m.replyTo.body || <em>attachment</em>}
        </blockquote>
      )}
      {m.body && (
        <div className="message-body">
          {m.body}
          {m.editedAt && <span className="edited"> (edited)</span>}
        </div>
      )}
      {m.attachments.map((a) => (
        <div key={a.id} className="attachment">
          {a.isImage ? (
            <a href={api.attachmentUrl(a.id, true)} target="_blank" rel="noreferrer">
              <img src={api.attachmentUrl(a.id, true)} alt={a.name} loading="lazy" />
            </a>
          ) : (
            <a className="file-link" href={api.attachmentUrl(a.id)} download={a.name}>
              📄 {a.name}
            </a>
          )}
          <div className="attachment-meta">
            {a.isImage && (
              <a href={api.attachmentUrl(a.id)} download={a.name}>
                {a.name}
              </a>
            )}{' '}
            <span className="muted">({formatSize(a.size)})</span>
            {a.comment && <div className="attachment-comment">comment: {a.comment}</div>}
          </div>
          {!m.body && m.editedAt && <span className="edited">(edited)</span>}
        </div>
      ))}
    </div>
  );
});
