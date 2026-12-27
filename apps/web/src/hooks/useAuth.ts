import { useCallback, useState } from 'react';
import type { UserRole } from '@krikbuzz-pulse/shared';
import { apiFetch } from '../lib/api.js';

export interface AuthSessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

interface AuthResponse {
  token: string;
  user: AuthSessionUser;
}

const STORAGE_KEY = 'krikbuzz_pulse_auth';

function loadStoredAuth(): { token: string | null; user: AuthSessionUser | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { token: null, user: null };
    const parsed = JSON.parse(raw) as { token?: string; user?: AuthSessionUser };
    if (parsed.token && parsed.user) {
      return { token: parsed.token, user: parsed.user };
    }
  } catch {
    // ignore corrupted storage
  }
  return { token: null, user: null };
}

export function useAuth() {
  const initial = loadStoredAuth();
  const [token, setToken] = useState<string | null>(initial.token);
  const [user, setUser] = useState<AuthSessionUser | null>(initial.user);
  const [loading, setLoading] = useState(false);

  const persist = useCallback((nextToken: string, nextUser: AuthSessionUser) => {
    setToken(nextToken);
    setUser(nextUser);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: nextToken, user: nextUser }));
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      try {
        const res = await apiFetch<AuthResponse>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        persist(res.token, res.user);
        return res.user;
      } finally {
        setLoading(false);
      }
    },
    [persist],
  );

  const signup = useCallback(
    async (email: string, password: string, name: string) => {
      setLoading(true);
      try {
        const res = await apiFetch<AuthResponse>('/auth/signup', {
          method: 'POST',
          body: JSON.stringify({ email, password, name }),
        });
        persist(res.token, res.user);
        return res.user;
      } finally {
        setLoading(false);
      }
    },
    [persist],
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    localStorage.removeItem(STORAGE_KEY);
  }, []);

  return { token, user, loading, login, signup, logout };
}
