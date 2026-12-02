/**
 * The language the person picked, kept on this phone. Same file in the rider
 * and driver apps; each app keeps its own words in copy.ts.
 */
import { isLang, type Lang } from '@drivers/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

const KEY = 'language';

interface LangState {
  lang: Lang;
  /** False until the saved choice has been read, so screens don't flash English. */
  ready: boolean;
  /** True once the person has chosen, so the welcome screen can skip the question. */
  chosen: boolean;
  setLang: (lang: Lang) => void;
}

const LangContext = createContext<LangState>({ lang: 'en', ready: false, chosen: false, setLang: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');
  const [ready, setReady] = useState(false);
  const [chosen, setChosen] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (isLang(v)) {
          setLangState(v);
          setChosen(true);
        }
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    setChosen(true);
    AsyncStorage.setItem(KEY, next).catch(() => {});
  }, []);

  return <LangContext.Provider value={{ lang, ready, chosen, setLang }}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);
