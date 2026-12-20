import { create } from 'zustand';

/** "system" = follow the device (the default), "light" = day, "dark" = night. */
export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = 'imenu.theme';
/** colour palette: "amber" (the original look) or "verifone" (blue / black / aquamarine) */
export type Palette = 'amber' | 'verifone';
const PKEY = 'imenu.palette';
const readPalette = (): Palette => { try { return localStorage.getItem(PKEY) === 'verifone' ? 'verifone' : 'amber'; } catch { return 'amber'; } };
export function applyPalette(p: Palette) {
  document.documentElement.dataset.palette = p;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', p === 'verifone' ? '#000000' : '#111827');
}

const read = (): ThemeMode => {
  try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark' || v === 'system') return v; } catch { /* private mode */ }
  return 'system';
};

export function isDark(mode: ThemeMode): boolean {
  return mode === 'dark' || (mode === 'system' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches);
}

export function applyTheme(mode: ThemeMode) {
  const dark = isDark(mode);
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  // colours the Android/Chrome status bar
  applyPalette(useThemeStore.getState().palette);
}

interface ThemeState { mode: ThemeMode; setMode: (m: ThemeMode) => void; palette: Palette; setPalette: (p: Palette) => void; }
export const useThemeStore = create<ThemeState>((set) => ({
  mode: read(),
  palette: readPalette(),
  setPalette: (palette) => { try { localStorage.setItem(PKEY, palette); } catch { /* ignore */ } applyPalette(palette); set({ palette }); },
  setMode: (mode) => {
    try { localStorage.setItem(KEY, mode); } catch { /* ignore */ }
    applyTheme(mode);
    set({ mode });
  },
}));

/** Call once at start-up: applies the saved theme and follows the device setting while on "system". */
export function initTheme() {
  applyTheme(useThemeStore.getState().mode);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (useThemeStore.getState().mode === 'system') applyTheme('system');
  });
}
