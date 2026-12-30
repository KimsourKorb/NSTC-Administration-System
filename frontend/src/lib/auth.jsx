import { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { api, setCsrf, setUnauthorizedHandler } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, next: null });

  const refresh = useCallback(async () => {
    try {
      const me = await api.get('/auth/me');
      setCsrf(me.csrfToken);
      setState({ loading: false, user: me.user, next: me.next });
      return me;
    } catch {
      setCsrf(null);
      setState({ loading: false, user: null, next: null });
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
    setUnauthorizedHandler(() => setState({ loading: false, user: null, next: null }));
  }, [refresh]);

  const value = useMemo(() => ({
    ...state,
    refresh,
    login: async (login, password, remember) => {
      const r = await api.post('/auth/login', { login, password, remember });
      setCsrf(r.csrfToken);
      return refresh();
    },
    logout: async () => {
      try { await api.post('/auth/logout'); } finally { setCsrf(null); setState({ loading: false, user: null, next: null }); }
    },
    can: (code) => Boolean(state.user && (state.user.isSuperAdmin || state.user.permissions.includes(code))),
  }), [state, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
