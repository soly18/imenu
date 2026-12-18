import { registerPlugin } from '@capacitor/core';

/**
 * The built-in scale of a scale terminal (serial port, read by the native "Scale" plugin of the Android app).
 * The native side only delivers the raw bytes; the weight is found here, so a different scale protocol is a change in parseWeight().
 */
export interface ScaleConfig {
  on: boolean; model: string; port: string; baud: number; format: string;      // format: 8none | 7even | 7odd | 8even
  query: string;                  // text sent over and over (every 300 ms) when the scale only answers a request
  tareCmd: string; zeroCmd: string;   // commands for the scale's own Tare / Zero keys (empty: the app tares by itself)
}
export const EMPTY_SCALE: ScaleConfig = { on: false, model: '', port: '', baud: 0, format: '8none', query: '', tareCmd: '', zeroCmd: '' };

/** Known scale terminals: choosing one fills in how its serial port is set. */
export const SCALE_MODELS: { id: string; name: string; port: string; baud: number; format: string }[] = [
  { id: 'wintec_acs_s60c', name: 'Wintec ACS-S60C (WT35762, 15 kg)', port: '/dev/ttySAC4', baud: 9600, format: '8none' },
  { id: 'generic', name: 'Other scale (serial, text)', port: '/dev/ttyS1', baud: 9600, format: '8none' },
];

const KEY = 'imenu.scale.local';
/** Settings made on this device only (⚙ in the weight window): they win over the terminal's settings from Back Office. */
export const loadLocalScale = (): ScaleConfig | null => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v ? { ...EMPTY_SCALE, ...v } : null; } catch { return null; } };
export const saveLocalScale = (s: ScaleConfig | null) => { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* private mode */ } };
export const withModelDefaults = (c: ScaleConfig): ScaleConfig => {
  const m = SCALE_MODELS.find((x) => x.id === c.model);
  return { ...c, port: c.port || m?.port || '/dev/ttySAC4', baud: c.baud || m?.baud || 9600 };
};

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

/** The last weight in a piece of scale text: "ST,GS,  0.118kg", "= 0.118", "+000.118 kg", "0.118" … ('?' / 'US' / 'M' = still moving, 'NT' / 'NET' = tare is on). */
export function parseWeight(text: string): { kg: number; stable: boolean | null; net: boolean } | null {
  const frames = text.split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean);
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    const m = f.match(/[-+]?\s?\d{1,3}\.\d{1,3}/g);
    if (!m) continue;
    let kg = parseFloat(m[m.length - 1].replace(/\s/g, ''));
    if (!Number.isFinite(kg)) continue;
    if (/\d\s*g\b/i.test(f) && !/kg/i.test(f)) kg = kg / 1000;          // grams
    const stable = /\b(US|MOT)\b|\?/i.test(f) ? false : /\b(ST|STABLE)\b/i.test(f) ? true : null;
    return { kg: Math.round(kg * 1000) / 1000, stable, net: /\b(NT|NET)\b/i.test(f) };
  }
  return null;
}

// ── the shared state of the scale: one connection, any number of screens watching it ────────────────────────
export type ScaleStatus = 'off' | 'connecting' | 'waiting' | 'ok' | 'nodata' | 'error';
export interface ScaleState {
  status: ScaleStatus; error: string;
  gross: number | null;        // what the scale sends
  zeroOff: number; tare: number;   // taken off by the app (software Zero / Tare)
  stable: boolean; hwNet: boolean; at: number;
}
export const netOf = (s: ScaleState) => (s.gross == null ? null : Math.round((s.gross - s.zeroOff - s.tare) * 1000) / 1000);
const blank = (): ScaleState => ({ status: 'off', error: '', gross: null, zeroOff: 0, tare: 0, stable: false, hwNet: false, at: 0 });
let state: ScaleState = blank();
const subs = new Set<() => void>();
const set = (p: Partial<ScaleState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const scaleState = () => state;
export const subscribeScale = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

type RawListener = (hex: string, text: string) => void;
const raws = new Set<RawListener>();
export const onRaw = (f: RawListener) => { raws.add(f); return () => { raws.delete(f); }; };

let handle: { remove: () => Promise<void> }[] = [];
let users = 0, buf = '', same = 0, timers: ReturnType<typeof setInterval>[] = [], cur: ScaleConfig | null = null, opening: Promise<unknown> | null = null;

const onData = (d: { hex: string; text: string }) => {
  raws.forEach((f) => f(d.hex, d.text));
  buf = (buf + d.text).slice(-300);
  const p = parseWeight(buf);
  if (!p) { if (state.status !== 'ok') set({ status: 'waiting', at: Date.now() }); return; }
  // no stability flag in the data: the same value several times in a row is stable
  same = state.gross === p.kg ? same + 1 : 0;
  set({ status: 'ok', error: '', gross: p.kg, stable: p.stable ?? same >= 2, hwNet: p.net, at: Date.now() });
};
const unescape = (s: string) => s.replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
const send = async (cmd: string) => {
  const c = cmd.trim(); if (!c) return;
  if (/^(0x|hex:)/i.test(c)) await Native.write({ hex: c.replace(/^(0x|hex:)/i, '') }); else await Native.write({ text: unescape(cmd) });
};

async function stopHandles() { for (const h of handle) { try { await h.remove(); } catch { /* gone */ } } handle = []; }
function clearTimers() { timers.forEach(clearInterval); timers = []; }

/** Opens the scale (once, shared by every screen); throws the reason when it cannot. */
export async function startScale(c: ScaleConfig): Promise<{ stty: string }> {
  users++;
  if (users > 1) { await opening?.catch(() => {}); return { stty: '' }; }
  cur = c; buf = ''; same = 0; state = { ...blank(), status: 'connecting' }; subs.forEach((f) => f());
  const [bits, parity] = [c.format.startsWith('7') ? 7 : 8, c.format.endsWith('even') ? 'even' : c.format.endsWith('odd') ? 'odd' : 'none'];
  const run = (async () => {
    handle = [await Native.addListener('data', onData), await Native.addListener('error', (e) => set({ status: 'error', error: e?.message || 'read error' }))];
    const r = await Native.open({ port: c.port, baud: c.baud, parity, bits });
    set({ status: 'waiting', at: Date.now() });
    if (c.query) timers.push(setInterval(() => { send(c.query).catch(() => {}); }, 300));
    timers.push(setInterval(() => {          // the port is open but nothing arrives
      if ((state.status === 'ok' || state.status === 'waiting') && Date.now() - state.at > 3000) set({ status: 'nodata' });
    }, 1000));
    return r;
  })();
  opening = run;
  try { return await run; }
  catch (e: any) { users = Math.max(0, users - 1); clearTimers(); await stopHandles(); set({ status: 'error', error: String(e?.message || e) }); throw e; }
  finally { opening = null; }
}
export async function stopScale() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  clearTimers(); await stopHandles(); cur = null;
  try { await Native.close(); } catch { /* not open */ }
  state = { ...blank() }; subs.forEach((f) => f());
}

/** The Tare / Zero keys: the scale's own (when a command is set for the model), otherwise the app takes the weight off by itself. */
export async function tareScale() {
  if (cur?.tareCmd) { await send(cur.tareCmd); return; }
  if (state.gross != null) set({ tare: Math.round((state.gross - state.zeroOff) * 1000) / 1000 });
}
export async function zeroScale() {
  if (cur?.zeroCmd) { await send(cur.zeroCmd); return; }
  if (state.gross != null) set({ zeroOff: state.gross, tare: 0 });
}
export function clearTare() { set({ tare: 0 }); }
