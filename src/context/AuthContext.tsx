/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { User } from '../types';
import { api, ApiError, invalidateRequests, unauthorized } from '../utils/http';

type Profile = Pick<User, 'id' | 'role' | 'email' | 'name'>;
type Credentials = { email: string; password: string };
type Registration = Credentials & { name: string; role: 'CUSTOMER' | 'SUPPLIER' };
type State = {
  status: 'loading' | 'anonymous' | 'authenticated' | 'unavailable';
  user: Profile | null;
  message?: string;
};
type Actions = {
  login: (data: Credentials) => Promise<void>;
  register: (data: Registration) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  refresh: () => Promise<void>;
};
const AuthContext = createContext<(State & Actions) | undefined>(undefined);
const initial: State = { status: 'loading', user: null };
const anonymous: State = { status: 'anonymous', user: null };

function authenticated(result: { user: Profile }): State {
  const { id, name, email, role } = result.user;
  if (
    !id ||
    ![id, name, email, role].every((v) => typeof v === 'string') ||
    !['USER', 'CUSTOMER', 'SUPPLIER', 'ADMIN'].includes(role)
  )
    throw new Error('Некорректный профиль');
  return { status: 'authenticated', user: { id, name, email, role } };
}

function controller(setState: (value: State) => void) {
  let state = initial;
  let revision = 0;
  let active = false;
  let channel: BroadcastChannel | undefined;
  let queue = Promise.resolve();
  let pending = 0;
  let recheck = false;
  function publish(next: State) {
    if (!active) return;
    if (state.user?.id !== next.user?.id || state.user?.role !== next.user?.role)
      invalidateRequests();
    state = next;
    setState(next);
  }
  async function refresh() {
    if (pending) {
      recheck = true;
      return;
    }
    const version = ++revision;
    try {
      const result = await api<{ user: Profile }>('/api/auth/me');
      if (version === revision) publish(authenticated(result));
    } catch (error) {
      if (version !== revision) return;
      if (error instanceof ApiError && error.status === 401) publish(anonymous);
      else
        publish({
          status: 'unavailable',
          user: null,
          message: error instanceof ApiError ? error.message : 'Не удалось проверить сессию.',
        });
    }
  }
  function expired() {
    if (pending) {
      recheck = true;
      return;
    }
    revision++;
    publish({ ...anonymous, message: 'Сессия завершена. Войдите снова.' });
  }
  // Serialize until response headers (including Set-Cookie) and body have arrived.
  // Web Locks also coordinate tabs where supported.
  function change(action: 'login' | 'register' | 'logout' | 'logout-all', data?: Credentials) {
    pending++;
    revision++;
    invalidateRequests();
    async function execute() {
      if (!active) throw new Error('Операция отменена');
      try {
        const result = await api<{ user: Profile }>('/api/auth/' + action, 'POST', data);
        invalidateRequests();
        publish(data ? authenticated(result) : anonymous);
        channel?.postMessage('changed');
      } catch (error) {
        if (!data && error instanceof ApiError && error.status === 401) expired();
        throw error;
      }
    }
    const current = queue
      .then(async () => {
        if (navigator.locks) await navigator.locks.request('wtb-auth', execute);
        else await execute();
      })
      .finally(() => {
        pending--;
        if (!pending && recheck && active) {
          recheck = false;
          void refresh();
        }
      });
    queue = current.catch(() => {});
    return current;
  }
  function connect() {
    active = true;
    for (const storage of ['localStorage', 'sessionStorage'] as const) {
      try {
        window[storage].removeItem('token');
        window[storage].removeItem('user');
      } catch {
        /* Storage can be disabled. Cookies remain server-managed. */
      }
    }
    if (typeof window.BroadcastChannel === 'function') {
      channel = new window.BroadcastChannel('wtb-auth');
      channel.onmessage = ({ data }) => {
        if (data !== 'changed') return;
        revision++;
        invalidateRequests();
        publish(initial);
        void refresh();
      };
    }
    const focus = () => {
      void refresh();
    };
    const visible = () => {
      if (!document.hidden) focus();
    };
    window.addEventListener(unauthorized, expired);
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', visible);
    void refresh();
    return () => {
      active = false;
      revision++;
      invalidateRequests();
      channel?.close();
      window.removeEventListener(unauthorized, expired);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visible);
    };
  }
  return {
    connect,
    actions: {
      refresh,
      login: (data: Credentials) => change('login', data),
      register: (data: Registration) => change('register', data),
      logout: () => change('logout'),
      logoutAll: () => change('logout-all'),
    },
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const auth = useMemo(() => controller(setState), []);
  useEffect(() => auth.connect(), [auth]);
  return (
    <AuthContext.Provider value={{ ...state, ...auth.actions }}>{children}</AuthContext.Provider>
  );
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
