import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";

// public/index.html sets data-theme before the first paint. Keep the key the same there.
const STORAGE_KEY = "theme";
const EVENT = "themechange";

const current = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

const subscribe = (onChange: () => void) => {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
};

const toggle = () => {
  const next: Theme = current() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage is off: the choice lasts until the page closes.
  }
  window.dispatchEvent(new Event(EVENT));
};

export function useTheme(): [Theme, () => void] {
  return [useSyncExternalStore(subscribe, current), toggle];
}
