import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api } from './api.js';

const Ctx = createContext({ settings: {}, reload: () => {} });

export function PublicSettingsProvider({ children }) {
  const [settings, setSettings] = useState(/** @type {Record<string, any>} */ ({}));
  const reload = useCallback(() => api.get('/public/settings').then((s) => {
    setSettings(s);
    document.title = s['site.title_en'] ? `NSTC Admin · ${s['institution.name_en']}` : 'NSTC Admin';
  }).catch(() => {}), []);
  useEffect(() => { reload(); }, [reload]);
  return <Ctx.Provider value={{ settings, reload }}>{children}</Ctx.Provider>;
}

export const usePublicSettings = () => useContext(Ctx).settings;
export const useReloadPublicSettings = () => useContext(Ctx).reload;
