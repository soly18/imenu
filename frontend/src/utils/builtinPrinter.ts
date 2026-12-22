import { registerPlugin } from '@capacitor/core';
import api from '@/api/client';
import { isNativeApp } from '@/utils/scale';

/** The printer built into a terminal (e.g. the Wintec scale terminal): how it is connected, kept on this device. */
export type BuiltinPrinterConfig = { enabled: boolean; kind: 'serial' | 'usb'; path: string; baud: number; usb: string; terminalId: number | null; terminalName: string };
const KEY = 'imenu.builtinPrinter';
const EMPTY: BuiltinPrinterConfig = { enabled: false, kind: 'serial', path: '', baud: 115200, usb: '', terminalId: null, terminalName: '' };
export const loadBuiltinPrinter = (): BuiltinPrinterConfig => { try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...EMPTY }; } };
export const saveBuiltinPrinter = (c: BuiltinPrinterConfig) => {
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private mode */ }
  window.dispatchEvent(new Event('imenu-printer-config'));
};

export type PrinterDiag = { text: string; ports: { path: string; read: boolean; write: boolean }[]; usb: { id: string; name: string; printerClass: boolean; permission: boolean }[] };
interface PrinterPlugin {
  diagnose(): Promise<PrinterDiag>;
  open(o: { kind: string; path?: string; baud?: number; usb?: string }): Promise<{ stty?: string }>;
  write(o: { data: string; chunk?: number }): Promise<{ bytes: number }>;
  close(): Promise<void>;
  keepAwake(o: { on: boolean }): Promise<void>;
}
const Native = registerPlugin<PrinterPlugin>('Printer');
export const builtinPrinterSupported = () => isNativeApp();
export const diagnosePrinter = () => Native.diagnose();

let openKey = '';
async function ensureOpen(c: BuiltinPrinterConfig) {
  const key = JSON.stringify([c.kind, c.path, c.baud, c.usb]);
  if (openKey === key) return;
  try { await Native.close(); } catch { /* not open */ }
  openKey = '';
  await Native.open({ kind: c.kind, path: c.path, baud: c.baud, usb: c.usb });
  openKey = key;
}
export const closePrinter = async () => { openKey = ''; try { await Native.close(); } catch { /* not open */ } };

const b64 = (bytes: number[]) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
/** plain ESC/POS text test (no Hebrew): proves the port and the speed are right */
export async function printLocalTest(c: BuiltinPrinterConfig): Promise<void> {
  await ensureOpen(c);
  const text = `iMenu25\nBuilt-in printer test\n${new Date().toLocaleString()}\n${c.kind === 'usb' ? 'usb ' + c.usb : c.path + ' @ ' + c.baud}\n--------------------------------\n0123456789 ABCDEF abcdef\n`;
  const bytes = [0x1b, 0x40, ...Array.from(new TextEncoder().encode(text)), 0x0a, 0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x03];
  await Native.write({ data: b64(bytes) });
}

/** Sends a short numbered slip to every writable port (and USB printer), so the user can read which one came out of the printer. */
export async function probeAllPorts(diag: PrinterDiag, bauds: number[], onStep: (label: string) => void): Promise<string[]> {
  const sent: string[] = [];
  const base = loadBuiltinPrinter();
  let n = 0;
  const slip = async (c: BuiltinPrinterConfig, label: string) => {
    n += 1; onStep(label);
    try {
      await ensureOpen(c);
      const text = `\n#${n}\n${label}\n`;
      await Native.write({ data: b64([0x1b, 0x40, ...Array.from(new TextEncoder().encode(text)), 0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x03]) });
      sent.push(`#${n} ${label}`);
      await new Promise((r) => setTimeout(r, 1200));
    } catch { /* this one does not work: skip */ }
  };
  for (const u of diag.usb) await slip({ ...base, kind: 'usb', usb: u.id }, `usb ${u.id}`);
  for (const p of diag.ports.filter((x) => x.write && !/ttySAC4$/.test(x.path))) for (const b of bauds) await slip({ ...base, kind: 'serial', path: p.path, baud: b }, `${p.path} @ ${b}`);
  await closePrinter();
  return sent;
}

/** What the print agent is doing right now (shown in the setup screen). */
export type AgentStatus = { running: boolean; lastOk: number; error: string; printed: number };
let status: AgentStatus = { running: false, lastOk: 0, error: '', printed: 0 };
const listeners = new Set<() => void>();
export const getAgentStatus = () => status;
export const onAgentStatus = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const setStatus = (p: Partial<AgentStatus>) => { status = { ...status, ...p }; listeners.forEach((f) => f()); };

/** Long-polls the server for print jobs of this terminal and prints them. Returns a stop function. */
export function startPrintAgent(getConfig: () => BuiltinPrinterConfig, terminalId: () => number | null): () => void {
  let stop = false;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  setStatus({ running: true, error: '' });
  Native.keepAwake({ on: true }).catch(() => undefined);
  (async () => {
    while (!stop) {
      const c = getConfig(), tid = terminalId();
      if (!c.enabled) { setStatus({ error: 'disabled' }); await sleep(3000); continue; }
      if (!tid) { setStatus({ error: 'noterminal' }); await sleep(3000); continue; }
      try {
        const r = await api.get<{ jobs: { id: string; data: string }[] }>('/device-print/poll', { params: { terminalId: tid, wait: 25 }, timeout: 40000 });
        setStatus({ lastOk: Date.now(), error: '' });
        for (const j of r.data.jobs) {
          try { const cc = getConfig(); await ensureOpen(cc); await Native.write({ data: j.data }); await api.post('/device-print/result', { terminalId: tid, id: j.id, ok: true }); setStatus({ printed: status.printed + 1 }); }
          catch (e: any) { openKey = ''; setStatus({ error: 'print: ' + String(e?.message || e) }); await api.post('/device-print/result', { terminalId: tid, id: j.id, ok: false, error: String(e?.message || e) }).catch(() => undefined); }
        }
      } catch (e: any) { setStatus({ error: e?.response?.data?.code || e?.message || 'offline' }); await sleep(5000); }
    }
  })();
  return () => { stop = true; setStatus({ running: false }); Native.keepAwake({ on: false }).catch(() => undefined); };
}
