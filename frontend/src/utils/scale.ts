import { registerPlugin } from '@capacitor/core';

/**
 * The built-in scale of a scale terminal (serial port, read by the native "Scale" plugin of the Android app).
 * The native side only delivers the raw bytes; the weight is found here, so a different scale protocol is a change in parseWeight().
 */
export interface ScaleSettings { on: boolean; port: string; baud: number; parity: 'none' | 'even' | 'odd'; bits: number; query: string }
export const DEFAULT_SCALE: ScaleSettings = { on: false, port: '/dev/ttySAC4', baud: 9600, parity: 'none', bits: 8, query: '' };
const KEY = 'imenu.scale';

export const loadScale = (): ScaleSettings => {
  try { return { ...DEFAULT_SCALE, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULT_SCALE }; }
};
export const saveScale = (s: ScaleSettings) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } };

interface ScalePlugin {
  list(): Promise<{ ports: { path: string; read: boolean; write: boolean }[] }>;
  open(o: { port: string; baud: number; parity: string; bits: number }): Promise<{ stty: string; canWrite: boolean }>;
  write(o: { text?: string; hex?: string }): Promise<void>;
  close(): Promise<void>;
  addListener(ev: 'data' | 'error', fn: (d: any) => void): Promise<{ remove: () => Promise<void> }>;
}
const Native = registerPlugin<ScalePlugin>('Scale');
/** only the Android app can reach the serial port */
export const scaleSupported = () => !!(window as any).Capacitor?.isNativePlatform?.();
export const scaleApi = Native;

export interface Reading { kg: number; stable: boolean; at: number }

/** The last weight in a piece of scale text: "ST,GS,  0.118kg", "= 0.118", "+000.118 kg", "0.118" … ('?' / 'US' / 'M' = still moving). */
export function parseWeight(text: string): { kg: number; stable: boolean | null } | null {
  const frames = text.split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean);
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    const m = f.match(/[-+]?\s?\d{1,3}\.\d{1,3}/g);
    if (!m) continue;
    let kg = parseFloat(m[m.length - 1].replace(/\s/g, ''));
    if (!Number.isFinite(kg)) continue;
    if (/\d\s*g\b/i.test(f) && !/kg/i.test(f)) kg = kg / 1000;          // grams
    const stable = /\b(US|MOT)\b|\?/i.test(f) ? false : /\b(ST|STABLE)\b/i.test(f) ? true : null;
    return { kg: Math.round(kg * 1000) / 1000, stable };
  }
  return null;
}

type Listener = (r: Reading) => void;
type RawListener = (hex: string, text: string) => void;
let handle: { remove: () => Promise<void> }[] = [];
let users = 0, buf = '', last: Reading | null = null, same = 0;
const listeners = new Set<Listener>(), raws = new Set<RawListener>();
let lastError = '';

const onData = (d: { hex: string; text: string }) => {
  raws.forEach((f) => f(d.hex, d.text));
  buf = (buf + d.text).slice(-300);
  const p = parseWeight(buf);
  if (!p) return;
  // no stability flag in the data: the same value several times in a row is stable
  same = last && last.kg === p.kg ? same + 1 : 0;
  const r: Reading = { kg: p.kg, stable: p.stable ?? same >= 2, at: Date.now() };
  last = r; listeners.forEach((f) => f(r));
};

/** Opens the scale (once, shared); returns what it said, or throws the reason. */
export async function startScale(s: ScaleSettings): Promise<{ stty: string }> {
  users++;
  if (users > 1) return { stty: '' };
  lastError = ''; buf = ''; last = null; same = 0;
  try {
    handle = [await Native.addListener('data', onData), await Native.addListener('error', (e) => { lastError = e?.message || 'read error'; })];
    const r = await Native.open({ port: s.port, baud: s.baud, parity: s.parity, bits: s.bits });
    if (s.query) { const q = s.query.replace(/\\r/g, '\r').replace(/\\n/g, '\n'); await Native.write({ text: q }).catch(() => {}); }
    return r;
  } catch (e) { users = Math.max(0, users - 1); await stopHandles(); throw e; }
}
async function stopHandles() { for (const h of handle) { try { await h.remove(); } catch { /* gone */ } } handle = []; }
export async function stopScale() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  await stopHandles(); try { await Native.close(); } catch { /* not open */ }
}
export const onReading = (f: Listener) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const onRaw = (f: RawListener) => { raws.add(f); return () => { raws.delete(f); }; };
export const lastReading = () => last;
export const lastScaleError = () => lastError;
