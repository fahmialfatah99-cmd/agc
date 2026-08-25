import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore } from './stores/auth';
import { api } from './api/client';
import { Spinner } from './components/ui';
import { LoginPage, RegisterPage } from './pages/Login';
import { DashboardPage } from './pages/Dashboard';
import { ProjectPage } from './pages/ProjectPage';
import { SettingsPage } from './pages/Settings';
import { ProfilePage } from './pages/Profile';
import { reconnectSocket, disconnectSocket } from './lib/socket';

export default function App() {
  const [booted, setBooted] = useState(false);
  const location = useLocation();
  const authed = Boolean(useAuthStore((s) => s.accessToken));
  const user = useAuthStore((s) => s.user);

  // Silent refresh on boot: the httpOnly cookie restores the session.
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          useAuthStore.getState().setSession(data.user, data.accessToken);
          reconnectSocket();
        }
      } finally {
        setBooted(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (authed) reconnectSocket();
    else disconnectSocket();
  }, [authed]);

  if (!booted) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-6 w-6 text-indigo-400" />
      </div>
    );
  }

  if (!authed || !user) {
    // If a login page just completed login it sets state directly; guard by path.
    if (location.pathname === '/login' || location.pathname === '/register') {
      return (
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      );
    }
    return <Navigate to="/login" replace />;
  }

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="/dashboard" element={<DashboardPage />} />
      <Route path="/project/:projectId" element={<ProjectPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/profile" element={<ProfilePage />} />
      <Route
        path="/login"
        element={<Navigate to="/dashboard" replace />}
      />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

/** Small helper used by auth pages to complete login. */
export async function completeLogin(email: string, password: string) {
  const data = await api<{ accessToken: string; user: any }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  useAuthStore.getState().setSession(data.user, data.accessToken);
  reconnectSocket();
}
