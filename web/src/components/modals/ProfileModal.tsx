import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import { ErrorText, Modal, useAction } from '../common';

export function ProfileModal({ onClose }: { onClose: () => void }) {
  const user = useAuth((s) => s.user)!;
  const setUser = useAuth((s) => s.setUser);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const pw = useAction();
  const del = useAction();

  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    void pw.run(async () => {
      await api.auth.changePassword(current, next);
      setCurrent('');
      setNext('');
      setDone(true);
    });
  };

  const deleteAccount = (e: FormEvent) => {
    e.preventDefault();
    if (!confirm('Delete your account permanently? Rooms you own will be deleted with all their messages and files.')) return;
    void del.run(async () => {
      await api.auth.deleteAccount(deletePassword);
      setUser(null);
    });
  };

  return (
    <Modal title="Profile" onClose={onClose}>
      <p>
        Username: <strong>{user.username}</strong>
        <br />
        Email: {user.email}
      </p>
      <form className="stack" onSubmit={changePassword}>
        <h4>Change password</h4>
        <input type="password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        <input type="password" placeholder="New password (min 8 characters)" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required />
        <ErrorText error={pw.error} />
        {done && <div className="muted">Password changed.</div>}
        <button className="btn primary" disabled={pw.busy}>
          Change password
        </button>
      </form>
      <form className="stack danger-zone" onSubmit={deleteAccount}>
        <h4>Delete account</h4>
        <p className="muted small">Removes your account, the rooms you own (with all messages and files) and your memberships in other rooms.</p>
        <input type="password" placeholder="Confirm with your password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} required />
        <ErrorText error={del.error} />
        <button className="btn danger" disabled={del.busy}>
          Delete account
        </button>
      </form>
    </Modal>
  );
}
