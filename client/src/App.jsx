import { useCallback, useEffect, useState } from 'react';
import { fetchCurrentUser, getStoredToken, setStoredToken } from './api.js';
import AuthPage from './pages/AuthPage.jsx';
import Dashboard from './pages/Dashboard.jsx';

export default function App() {
  const [token, setToken] = useState(() => getStoredToken());
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(Boolean(getStoredToken()));
  const [expiredMessage, setExpiredMessage] = useState('');

  const handleSessionExpired = useCallback((message) => {
    setStoredToken('');
    setToken('');
    setUser(null);
    setExpiredMessage(message || 'Your session expired. Please log in again.');
  }, []);

  useEffect(() => {
    if (!token) {
      setCheckingSession(false);
      return;
    }

    let cancelled = false;
    fetchCurrentUser(token)
      .then((data) => {
        if (!cancelled) {
          setUser(data.user);
          setCheckingSession(false);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.authExpired || err.status === 401) {
          handleSessionExpired('Your session expired. Please log in again.');
        } else {
          // If server is temporarily offline, keep token and let Dashboard show the offline state.
          setUser({ name: 'Account', email: '' });
        }
        setCheckingSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, handleSessionExpired]);

  function handleAuthSuccess({ token: nextToken, user: nextUser }) {
    setStoredToken(nextToken);
    setToken(nextToken);
    setUser(nextUser);
    setExpiredMessage('');
  }

  function handleLogout() {
    setStoredToken('');
    setToken('');
    setUser(null);
    setExpiredMessage('');
  }

  if (checkingSession) {
    return (
      <div className="auth-screen">
        <p className="loading-line">Opening your notes…</p>
      </div>
    );
  }

  if (!token || !user) {
    return (
      <AuthPage expiredMessage={expiredMessage} onAuthSuccess={handleAuthSuccess} />
    );
  }

  return (
    <Dashboard
      token={token}
      user={user}
      onSessionExpired={handleSessionExpired}
      onLogout={handleLogout}
    />
  );
}
