import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { Session } from '../../api/types';
import { useAuth } from '../../store/auth';
import { ErrorText, Modal, describeUserAgent, formatTime, useAction } from '../common';

export function SessionsModal({ onClose }: { onClose: () => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const { error, run } = useAction();
  const setUser = useAuth((s) => s.setUser);

  const load = useCallback(() => api.sessions.list().then((r) => setSessions(r.sessions)), []);
  useEffect(() => {
    void load();
  }, [load]);

  const revoke = (s: Session) =>
    run(async () => {
      await api.sessions.revoke(s.id);
      if (s.current) setUser(null);
      else await load();
    });

  return (
    <Modal title="Active sessions" onClose={onClose} wide>
      <ErrorText error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>Browser</th>
            <th>IP</th>
            <th>Signed in</th>
            <th>Last active</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id}>
              <td title={s.userAgent}>
                {describeUserAgent(s.userAgent)} {s.current && <strong>(this browser)</strong>}
              </td>
              <td>{s.ip}</td>
              <td>{formatTime(s.createdAt)}</td>
              <td>{formatTime(s.lastSeenAt)}</td>
              <td>
                <button className="btn" onClick={() => void revoke(s)}>
                  Log out
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
