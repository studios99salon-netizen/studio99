'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler, TOKEN_KEY, type User } from './api';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  updateProfile: (name: string, phone: string) => Promise<{ phone: string }>;
  logout: () => Promise<void>;
  /** Take a fresher copy of the signed-in account from the server, such as after agreeing to the terms. */
  applyUser: (user: User) => void;
}

const AuthContext = createContext<AuthState | null>(null);
const USER_KEY = 'studio99.user';

// The last confirmed account, so the app opens instantly instead of waiting on /me.
// The server still authorises every request; this only decides what to render first.
function readCachedUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch { return null; }
}
function cacheUser(user: User | null) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch { /* storage unavailable */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const signedOut = useCallback(() => {
    setToken(null);
    cacheUser(null);
    setUser(null);
    setLoading(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signedOut);
    let cancelled = false;
    let timer = 0;
    const syncSession = (useCache: boolean) => {
      window.clearTimeout(timer);
      const token = getToken();
      const cached = token && useCache ? readCachedUser() : null;
      if (!token) cacheUser(null);
      setUser(cached);
      setLoading(!!token && !cached);
      if (!token) return;

      let attempt = 0;
      const isCurrent = () => !cancelled && getToken() === token;
      const verify = () => {
        if (!isCurrent()) return;
        api<{ user: User }>('/api/auth/me')
          .then(({ user: confirmed }) => {
            if (!isCurrent()) return;
            cacheUser(confirmed);
            setUser(confirmed);
            setLoading(false);
          })
          .catch(() => {
            if (!isCurrent()) return;
            // Keep the confirmed account visible while the connection recovers.
            if (!cached && attempt >= 2) { setLoading(false); return; }
            timer = window.setTimeout(verify, Math.min(15_000, 1500 * 2 ** attempt++));
          });
      };
      verify();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === TOKEN_KEY || event.key === null)) syncSession(false);
    };
    syncSession(true);
    window.addEventListener('storage', onStorage);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('storage', onStorage);
      setUnauthorizedHandler(null);
    };
  }, [signedOut]);

  /** `name` is a username (such as "owner") or an email. */
  const login = useCallback(async (name: string, password: string) => {
    const r = await api<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ login: name, password }),
    });
    setToken(r.token);
    cacheUser(r.user);
    setUser(r.user);
  }, []);

  const logout = useCallback(async () => {
    const revoke = api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    signedOut();
    await revoke;
  }, [signedOut]);

  const updateProfile = useCallback(async (name: string, phone: string) => {
    const token = getToken();
    const r = await api<{ user: User; phone: string }>('/api/employee/profile', {
      method: 'PATCH', body: JSON.stringify({ name, phone }),
    });
    if (getToken() === token) {
      cacheUser(r.user);
      setUser(r.user);
    }
    return { phone: r.phone };
  }, []);

  const applyUser = useCallback((next: User) => {
    cacheUser(next);
    setUser(next);
  }, []);

  const value = useMemo(() => ({ user, loading, login, logout, updateProfile, applyUser }), [user, loading, login, logout, updateProfile, applyUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
