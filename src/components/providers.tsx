"use client";

/**
 * Theme + locale providers.
 *
 * Kept dependency-free: the only thing that matters is adding `dark` to
 * <html> before first paint (see the inline script in layout.tsx).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { translate, type Locale, type TranslationKey } from "@/lib/i18n";

type Theme = "light" | "dark";

interface AppContextValue {
  theme: Theme;
  toggleTheme: () => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const AppContext = createContext<AppContextValue | null>(null);

const THEME_KEY = "llmchess.theme";
const LOCALE_KEY = "llmchess.locale";

export function Providers({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");
  const [locale, setLocaleState] = useState<Locale>("fr");

  // Hydrate from storage / system preference after mount.
  useEffect(() => {
    const storedTheme = localStorage.getItem(THEME_KEY);
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const next: Theme = storedTheme === "dark" || storedTheme === "light" ? storedTheme : systemDark ? "dark" : "light";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");

    const storedLocale = localStorage.getItem(LOCALE_KEY);
    if (storedLocale === "fr" || storedLocale === "en") setLocaleState(storedLocale);
    else if (!navigator.language.toLowerCase().startsWith("fr")) setLocaleState("en");
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "dark" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", next === "dark");
      localStorage.setItem(THEME_KEY, next);
      return next;
    });
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    localStorage.setItem(LOCALE_KEY, next);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      theme,
      toggleTheme,
      locale,
      setLocale,
      t: (key, vars) => translate(locale, key, vars),
    }),
    [theme, toggleTheme, locale, setLocale],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside <Providers>");
  return context;
}
