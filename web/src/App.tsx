import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { onUnauthorized } from './api/client';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from './pages/AuthPages';
import { ChatPage } from './pages/ChatPage';
import { useAuth } from './store/auth';

export default function App() {
  const { user, checked, check, setUser } = useAuth();

  useEffect(() => {
    onUnauthorized(() => setUser(null));
    void check();
  }, [check, setUser]);

  if (!checked) return <div className="splash">Loading…</div>;

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/*" element={user ? <ChatPage /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}
