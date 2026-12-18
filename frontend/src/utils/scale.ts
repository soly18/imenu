import { registerPlugin } from '@capacitor/core';

/**
 * The built-in scale of a scale terminal (serial port, read by the native "Scale" plugin of the Android app).
 * The native side only delivers the raw bytes; the weight is found here, so a different scale protocol is a change in parseWeight().
 */
export interface ScaleConfig {
  on: boolean; model: string; port: string; baud: number;
  connection: 'builtin' | 'external';      // builtin: the serial port inside a scale terminal · external: a scale on a COM / USB port (Windows, Mac, Linux, Android)
  format: string;                          // data bits + parity: 8none | 7even | 7odd | 8even | 8odd | 7none
  stopBits: 1 | 2; flow: 'none' | 'hardware';
  usb: string;                             // external: the USB device "vvvv:pppp" to use again (empty: ask / the first one)
  query: string;                  // text sent over and over (every 300 ms) when the scale only answers a request
  tareCmd: string; zeroCmd: string;   // commands for the scale's own Tare / Zero keys (empty: the app tares by itself)
}
export const EMPTY_SCALE: ScaleConfig = { on: false, model: '', port: '', baud: 0, connection: 'builtin', format: '8none', stopBits: 1, flow: 'none', usb: '', query: '', tareCmd: '', zeroCmd: '' };

/** Known scale terminals: choosing one fills in how its serial port is set. */
export const SCALE_MODELS: { id: string; name: string; connection: 'builtin' | 'external'; port: string; baud: number; format: string }[] = [
  { id: 'wintec_acs_s60c', name: 'Wintec ACS-S60C (WT35762, 15 kg)', connection: 'builtin', port: '/dev/ttySAC4', baud: 9600, format: '8none' },
  { id: 'generic_builtin', name: 'Other built-in scale (serial, text)', connection: 'builtin', port: '/dev/ttyS1', baud: 9600, format: '8none' },
  { id: 'generic_external', name: 'External scale on a COM / USB port (text)', connection: 'external', port: '', baud: 9600, format: '8none' },
];
/** what choosing a model fills in */
export const modelDefaults = (id: string): Partial<ScaleConfig> => { const m = SCALE_MODELS.find((x) => x.id === id); return m ? { model: m.id, connection: m.connection, port: m.port, baud: m.baud, format: m.format } : { model: id }; };

const KEY = 'imenu.scale.local';
/** Settings made on this device only (⚙ in the weight window): they win over the terminal's settings from Back Office. */
export const loadLocalScale = (): ScaleConfig | null => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v ? { ...EMPTY_SCALE, ...v } : null; } catch { return null; } };
export const saveLocalScale = (s: ScaleConfig | null) => { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* private mode */ } };
export const withModelDefaults = (c: ScaleConfig): ScaleConfig => {
  const m = SCALE_MODELS.find((x) => x.id === c.model);
  const ext = c.connection === 'external';
  return { ...c, port: ext ? c.port : c.port || m?.port || '/dev/ttySAC4', baud: c.baud || m?.baud || 9600 };
};

interface ScalePlugin {
  list(): Promise<{ ports: { path: string; read: boolean; write: boolean }[] }>;
  listUsb(): Promise<{ devices: { id: string; name: string; serialDriver: boolean }[] }>;
  open(o: { port: string; baud: number; parity: string; bits: number; stop: number }): Promise<{ stty: string; canWrite: boolean }>;
  openUsb(o: { usb: string; baud: number; parity: string; bits: number; stop: number }): Promise<{ stty: string; canWrite: boolean }>;
  write(o: { text?: string; hex?: string }): Promise<void>;
  close(): Promise<void>;
  addListener(ev: 'data' | 'error', fn: (d: any) => void): Promise<{ remove: () => Promise<void> }>;
}
const Native = registerPlugin<ScalePlugin>('Scale');
export const isNativeApp = () => !!(window as any).Capacitor?.isNativePlatform?.();
const webSerial = () => (navigator as any).serial as any | undefined;
/** Whether this device can talk to the scale of this configuration: the Android app (built-in or USB) or Chrome / Edge on a computer (Web Serial: COM / USB). */
export const scaleSupportedFor = (c?: Pick<ScaleConfig, 'connection'> | null) => (c?.connection === 'external' ? isNativeApp() || !!webSerial() : isNativeApp());
export const scaleSupported = () => isNativeApp() || !!webSerial();
export const scaleApi = Native;

/** Computer browsers: the person picks the COM / USB port once (the browser remembers it); returns the USB id "vvvv:pppp" when there is one. */
export async function chooseWebPort(): Promise<string> {
  const serial = webSerial(); if (!serial) throw new Error('This browser cannot use COM / USB ports: use Chrome or Edge');
  const port = await serial.requestPort({});
  const i = port.getInfo?.() || {};
  return i.usbVendorId != null ? `${i.usbVendorId.toString(16).padStart(4, '0')}:${(i.usbProductId ?? 0).toString(16).padStart(4, '0')}` : '';
}

/**
 * The last weight in a piece of scale text. Known forms:
 *  - Wintec built-in scale:  "WGT:1 0.116P 0.000\r\n"  = status code, weight, mode letter, then a second number (the tare held by the scale)
 *  - generic: "ST,GS,  0.118kg", "= 0.118", "+000.118 kg", "0.118" ('?' / 'US' / 'M' = still moving, 'NT' / 'NET' = tare is on)
 */
export function parseWeight(text: string): { kg: number; stable: boolean | null; net: boolean; tare?: number; code?: number } | null {
  const frames = text.split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean);
  if (frames.length > 1 && !/[\r\n]$/.test(text)) frames.pop();          // the last line is still arriving: use the last complete one
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    if (/^WGT\b/i.test(f) && !/^WGT\s*:\s*\d+\s+[-+]?\d/i.test(f)) continue;           // a broken / half line of the Wintec format
    const w = f.match(/^WGT\s*:\s*(\d+)\s+([-+]?\d+(?:\.\d+)?)\s*([A-Za-z]*)\s+([-+]?\d+(?:\.\d+)?)\b/i);
    if (w) {
      const kg = parseFloat(w[2]), tare = parseFloat(w[4]);
      if (Number.isFinite(kg)) return { kg: Math.round(kg * 1000) / 1000, stable: null, net: false, tare: Number.isFinite(tare) ? Math.round(tare * 1000) / 1000 : undefined, code: Number(w[1]) };
    }
    const m = f.match(/[-+]?\s?\d{1,3}\.\d{1,3}/g);
    if (!m) continue;
    // the weight is the first number of the line (a second number, if any, is something else: tare, count …)
    let kg = parseFloat(m[0].replace(/\s/g, ''));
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
  status: ScaleStatus; error: string; needsPort?: boolean;
  gross: number | null;        // what the scale sends
  zeroOff: number; tare: number;   // taken off by the app (software Zero / Tare)
  stable: boolean; hwNet: boolean; hwTare: number; code: number | null; at: number;
}
export const netOf = (s: ScaleState) => (s.gross == null ? null : Math.round((s.gross - s.zeroOff - s.tare) * 1000) / 1000);
const blank = (): ScaleState => ({ status: 'off', error: '', gross: null, zeroOff: 0, tare: 0, stable: false, hwNet: false, hwTare: 0, code: null, at: 0 });
let state: ScaleState = blank();
const subs = new Set<() => void>();
const set = (p: Partial<ScaleState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const scaleState = () => state;
export const subscribeScale = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

type RawListener = (hex: string, text: string) => void;
const raws = new Set<RawListener>();
export const onRaw = (f: RawListener) => { raws.add(f); return () => { raws.delete(f); }; };

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const toText = (b: Uint8Array) => Array.from(b, (x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : x === 10 ? '\n' : x === 13 ? '\r' : '.')).join('');
const bytesOf = (cmd: string): Uint8Array => {
  const c = cmd.trim();
  if (/^(0x|hex:)/i.test(c)) { const h = c.replace(/^(0x|hex:)/i, '').replace(/[^0-9a-f]/gi, ''); return Uint8Array.from(h.match(/../g)?.map((x) => parseInt(x, 16)) || []); }
  return Uint8Array.from(unescape(cmd), (ch) => ch.charCodeAt(0) & 0xff);
};

// Web Serial (computers): the port, a reader loop
let wPort: any = null, wReader: any = null, wRun = false;
async function openWeb(c: ScaleConfig) {
  const serial = webSerial(); if (!serial) throw new Error('This browser cannot use COM / USB ports: use Chrome or Edge');
  const ports: any[] = await serial.getPorts();
  const want = (c.usb || '').toLowerCase();
  const port = ports.find((p) => { const i = p.getInfo?.() || {}; return want && i.usbVendorId != null && `${i.usbVendorId.toString(16).padStart(4, '0')}:${(i.usbProductId ?? 0).toString(16).padStart(4, '0')}` === want; }) || (!want ? ports[0] : undefined);
  if (!port) throw Object.assign(new Error('Press "Connect scale" and choose the COM / USB port of the scale'), { code: 'NEEDS_PORT' });
  await port.open({ baudRate: c.baud, dataBits: c.format.startsWith('7') ? 7 : 8, stopBits: c.stopBits, parity: c.format.endsWith('even') ? 'even' : c.format.endsWith('odd') ? 'odd' : 'none', flowControl: c.flow === 'hardware' ? 'hardware' : 'none' });
  wPort = port; wRun = true;
  (async () => {
    while (wRun && port.readable) {
      wReader = port.readable.getReader();
      try {
        for (;;) { const { value, done } = await wReader.read(); if (done) break; if (value?.length) onData({ hex: toHex(value), text: toText(value) }); }
      } catch (e: any) { if (wRun) set({ status: 'error', error: String(e?.message || e) }); }
      finally { try { wReader.releaseLock(); } catch { /* released */ } }
      break;
    }
  })();
}
async function closeWeb() {
  wRun = false;
  try { await wReader?.cancel(); } catch { /* closed */ }
  try { await wPort?.close(); } catch { /* closed */ }
  wPort = null; wReader = null;
}
async function writeWeb(cmd: string) {
  if (!wPort?.writable) throw new Error('The port is not open');
  const w = wPort.writable.getWriter(); try { await w.write(bytesOf(cmd)); } finally { w.releaseLock(); }
}

let handle: { remove: () => Promise<void> }[] = [];
let users = 0, buf = '', same = 0, timers: ReturnType<typeof setInterval>[] = [], cur: ScaleConfig | null = null, opening: Promise<unknown> | null = null;

const onData = (d: { hex: string; text: string }) => {
  raws.forEach((f) => f(d.hex, d.text));
  buf = (buf + d.text).slice(-300);
  const p = parseWeight(buf);
  if (!p) { if (state.status !== 'ok') set({ status: 'waiting', at: Date.now() }); return; }
  // no stability flag in the data: the same value several times in a row is stable
  same = state.gross === p.kg ? same + 1 : 0;
  set({ status: 'ok', error: '', gross: p.kg, stable: p.stable ?? same >= 3, hwNet: p.net, hwTare: p.tare ?? 0, code: p.code ?? null, at: Date.now() });
};
const unescape = (s: string) => s.replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
const send = async (cmd: string) => {
  const c = cmd.trim(); if (!c) return;
  if (wPort) return writeWeb(cmd);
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
    let r: { stty: string };
    if (isNativeApp()) {
      handle = [await Native.addListener('data', onData), await Native.addListener('error', (e) => set({ status: 'error', error: e?.message || 'read error' }))];
      r = c.connection === 'external'
        ? await Native.openUsb({ usb: c.usb, baud: c.baud, parity, bits, stop: c.stopBits })
        : await Native.open({ port: c.port, baud: c.baud, parity, bits, stop: c.stopBits });
    } else if (c.connection === 'external') { await openWeb(c); r = { stty: '' }; }
    else throw new Error('A built-in scale is read by the Android app on the scale terminal');
    set({ status: 'waiting', at: Date.now() });
    if (c.query) timers.push(setInterval(() => { send(c.query).catch(() => {}); }, 300));
    timers.push(setInterval(() => {          // the port is open but nothing arrives
      if ((state.status === 'ok' || state.status === 'waiting') && Date.now() - state.at > 3000) set({ status: 'nodata' });
    }, 1000));
    return r;
  })();
  opening = run;
  try { return await run; }
  catch (e: any) { users = Math.max(0, users - 1); clearTimers(); await stopHandles(); await closeWeb(); set({ status: 'error', error: String(e?.message || e), needsPort: e?.code === 'NEEDS_PORT' }); throw e; }
  finally { opening = null; }
}
export async function stopScale() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  clearTimers(); await stopHandles(); cur = null;
  await closeWeb();
  if (isNativeApp()) { try { await Native.close(); } catch { /* not open */ } }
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
