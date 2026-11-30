import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { api } from '../api/client';
import type { Message } from '../api/types';
import { sendMessage } from '../realtime/socket';
import { formatSize } from './common';
import { EmojiPicker } from './EmojiPicker';

const MAX_BYTES = 3 * 1024;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
const INLINE_IMAGE = /^image\/(png|jpeg|gif|webp|bmp|avif)$/;

interface PendingFile {
  key: string;
  file: File;
  comment: string;
}

interface Props {
  chatId: number;
  replyTo: Message | null;
  editing: Message | null;
  onClearReply: () => void;
  onClearEdit: () => void;
}

const encoder = new TextEncoder();

export function Composer({ chatId, replyTo, editing, onClearReply, onClearEdit }: Props) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Files already uploaded for the message being composed (key -> server id), so a retry after a
  // failed send reuses them instead of uploading again, and abandoned uploads can be discarded.
  const uploadedRef = useRef(new Map<string, { id: string; comment: string }>());
  // One id per outgoing message, kept across retries so the server can drop duplicate sends.
  const clientIdRef = useRef(crypto.randomUUID());
  const bytes = encoder.encode(text).length;

  useEffect(() => {
    if (editing) setText(editing.body);
    textRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (replyTo) textRef.current?.focus();
  }, [replyTo]);

  useEffect(() => {
    const uploaded = uploadedRef.current;
    return () => {
      for (const { id } of uploaded.values()) void api.chats.discardUpload(id).catch(() => undefined);
      uploaded.clear();
    };
  }, []);

  const discardUploaded = (key: string) => {
    const prev = uploadedRef.current.get(key);
    if (!prev) return;
    uploadedRef.current.delete(key);
    void api.chats.discardUpload(prev.id).catch(() => undefined);
  };

  const uploadOnce = async (f: PendingFile): Promise<string> => {
    const prev = uploadedRef.current.get(f.key);
    if (prev && prev.comment === f.comment) return prev.id;
    discardUploaded(f.key); // comment changed since the earlier attempt
    const id = (await api.chats.upload(chatId, f.file, f.comment)).attachment.id;
    uploadedRef.current.set(f.key, { id, comment: f.comment });
    return id;
  };

  const addFiles = (list: FileList | File[]) => {
    const accepted: PendingFile[] = [];
    for (const file of Array.from(list)) {
      const isImage = INLINE_IMAGE.test(file.type);
      if (isImage && file.size > MAX_IMAGE) {
        setError(`${file.name}: images are limited to 3 MB`);
        continue;
      }
      if (file.size > MAX_FILE) {
        setError(`${file.name}: files are limited to 20 MB`);
        continue;
      }
      accepted.push({ key: crypto.randomUUID(), file, comment: '' });
    }
    setFiles((prev) => [...prev, ...accepted].slice(0, 10));
  };

  const onPaste = (e: ClipboardEvent) => {
    const pasted = Array.from(e.clipboardData.files);
    if (pasted.length) {
      e.preventDefault();
      addFiles(pasted.map((f) => (f.name ? f : new File([f], `pasted-${Date.now()}.png`, { type: f.type }))));
    }
  };

  const insertEmoji = (emoji: string) => {
    const el = textRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    setText(text.slice(0, start) + emoji + text.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const submit = async () => {
    if (busy) return;
    if (bytes > MAX_BYTES) return setError('Message is too long (max 3 KB)');
    if (!text.trim() && !files.length) return;
    setError(null);
    setBusy(true);
    try {
      if (editing) {
        await api.messages.edit(editing.id, text);
        onClearEdit();
      } else {
        const uploaded: string[] = [];
        for (const f of files) uploaded.push(await uploadOnce(f));
        await sendMessage(chatId, { body: text, replyToId: replyTo?.id ?? null, attachmentIds: uploaded, clientId: clientIdRef.current });
        uploadedRef.current.clear(); // claimed by the sent message
        clientIdRef.current = crypto.randomUUID();
        setFiles([]);
        onClearReply();
      }
      setText('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      textRef.current?.focus();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape') {
      if (editing) {
        onClearEdit();
        setText('');
      } else onClearReply();
    }
  };

  return (
    <div className="composer">
      {(replyTo || editing) && (
        <div className="composer-context">
          {editing ? (
            <>
              Editing message{' '}
              <button
                className="icon-btn"
                onClick={() => {
                  onClearEdit();
                  setText('');
                }}
              >
                ×
              </button>
            </>
          ) : (
            <>
              Replying to <strong>{replyTo!.author?.username ?? 'deleted user'}</strong>: <span className="muted">{replyTo!.body.slice(0, 80)}</span>{' '}
              <button className="icon-btn" onClick={onClearReply}>
                ×
              </button>
            </>
          )}
        </div>
      )}
      {files.length > 0 && (
        <div className="pending-files">
          {files.map((f) => (
            <div key={f.key} className="pending-file">
              <span>
                📎 {f.file.name} <span className="muted">({formatSize(f.file.size)})</span>
              </span>
              <input
                placeholder="Optional comment"
                value={f.comment}
                maxLength={500}
                onChange={(e) => setFiles(files.map((x) => (x.key === f.key ? { ...x, comment: e.target.value } : x)))}
              />
              <button className="icon-btn" onClick={() => {
                  discardUploaded(f.key);
                  setFiles(files.filter((x) => x.key !== f.key));
                }}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="composer-row">
        <div className="composer-tools">
          <div className="emoji-anchor">
            <button className="btn" onClick={() => setEmojiOpen((v) => !v)} title="Emoji">
              😊
            </button>
            {emojiOpen && <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />}
          </div>
          {!editing && (
            <button className="btn" onClick={() => fileRef.current?.click()}>
              Attach
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
        <textarea
          ref={textRef}
          value={text}
          placeholder="Type a message… (Enter to send, Shift+Enter for a new line, paste images or files)"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          rows={3}
        />
        <div className="composer-send">
          <button className="btn primary" onClick={() => void submit()} disabled={busy}>
            {editing ? 'Save' : 'Send'}
          </button>
          {bytes > MAX_BYTES * 0.8 && <small className={bytes > MAX_BYTES ? 'over' : 'muted'}>{MAX_BYTES - bytes} bytes left</small>}
        </div>
      </div>
      {error && <div className="form-error">{error}</div>}
    </div>
  );
}
