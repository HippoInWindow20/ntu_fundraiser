import { useSyncExternalStore } from "react";

/** The user's choice; "system" follows the OS (prefers-color-scheme). Stored in localStorage. */
export type ThemeChoice = "system" | "light" | "dark";

// Keep in sync with the inline script in index.html, which applies the theme before first paint.
const STORAGE_KEY = "ntufun-theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function readChoice(): ThemeChoice {
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

let choice = readChoice();

const resolve = (c: ThemeChoice): "light" | "dark" => (c === "system" ? (media.matches ? "dark" : "light") : c);

function apply() {
  document.documentElement.classList.toggle("dark", resolve(choice) === "dark");
  for (const l of listeners) l();
}

// While on "system", follow OS changes live.
media.addEventListener("change", () => choice === "system" && apply());
// Another tab changed the setting.
window.addEventListener("storage", (e) => {
  if (e.key !== STORAGE_KEY) return;
  choice = readChoice();
  apply();
});

export function setTheme(next: ThemeChoice) {
  choice = next;
  if (next === "system") localStorage.removeItem(STORAGE_KEY);
  else localStorage.setItem(STORAGE_KEY, next);
  apply();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The current choice and what it resolves to right now. */
export function useTheme() {
  const current = useSyncExternalStore(subscribe, () => choice);
  const resolved = useSyncExternalStore(subscribe, () => resolve(choice));
  return { choice: current, resolved, setTheme };
}
