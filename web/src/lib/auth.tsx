import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getAuthToken, setAuthToken } from './api';
import type { AgentHealth, AuthUser } from './types';

interface AuthContextValue {
  user: AuthUser | null;
  health: AgentHealth | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, inviteCode: string) => Promise<void>;
  logout: () => void;
  refreshHealth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [health, setHealth] = useState<AgentHealth | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.health();
      setHealth(h);
    } catch {
      setHealth(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      let currentHealth: AgentHealth | null = null;
      try {
        currentHealth = await api.health();
        if (active) setHealth(currentHealth);
      } catch {
        if (active) setHealth(null);
      }

      const token = getAuthToken();
      if (token) {
        try {
          const res = await api.me();
          if (active) setUser(res.user);
        } catch {
          setAuthToken(null);
          if (active) setUser(null);
        }
      } else if (currentHealth?.desktopMode) {
        // Auto-authenticate inside local Electron CraftDock Desktop Launcher
        try {
          const res = await api.desktopSession();
          setAuthToken(res.token);
          if (active) setUser(res.user);
        } catch {
          // fallback to normal login screen
        }
      }
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await api.login(username, password);
    setAuthToken(res.token);
    setUser(res.user);
  }, []);

  const register = useCallback(async (username: string, password: string, inviteCode: string) => {
    const res = await api.register(username, password, inviteCode);
    setAuthToken(res.token);
    setUser(res.user);
  }, []);

  const logout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, health, loading, login, register, logout, refreshHealth }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
