import crypto from 'crypto';

/**
 * Print relay: when the server is not on the restaurant's network (cloud / data center) it cannot open a connection to a LAN printer
 * (192.168.x.x:9100). A small program on a PC in the restaurant (tools/relay/imenu-relay.js) connects OUT to the server, asks for print jobs
 * (long polling), sends them to the printers and reports back. The jobs live in memory only: whoever sent the bon is waiting for the result,
 * and a bon that nobody printed is marked "not printed" with a Print again button, so nothing needs to survive a restart.
 */
type Job = { id: string; host: string; port: number; data: string; timeoutMs: number; taken: boolean; resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

const jobs = new Map<string, Job>();
let lastSeen = 0;
let wake: (() => void)[] = [];

export const relayToken = () => (process.env.RELAY_TOKEN || '').trim();
export const relayConfigured = () => relayToken().length >= 16;
/** The relay asked for jobs within the last 45 s (a poll lasts up to 25 s). */
export const relayOnline = () => relayConfigured() && Date.now() - lastSeen < 45_000;
export const relayLastSeenSec = () => (lastSeen ? Math.round((Date.now() - lastSeen) / 1000) : null);

export function tokenOk(given: string): boolean {
  const a = Buffer.from(given), b = Buffer.from(relayToken());
  return relayConfigured() && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Queue one print job for the relay; resolves when the printer accepted it, rejects with the printer's / relay's error. */
export function relaySend(host: string, port: number, data: Buffer, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { jobs.delete(id); reject(new Error('Print relay did not answer (timeout)')); }, timeoutMs + 15_000);
    jobs.set(id, { id, host, port, data: data.toString('base64'), timeoutMs, taken: false, resolve, reject, timer });
    const w = wake; wake = []; w.forEach((f) => f());
  });
}

const pending = () => [...jobs.values()].filter((j) => !j.taken);

/** Long poll: jobs waiting for the relay, or an empty list after `waitMs`. */
let openPolls = 0;
const overlaps: number[] = [];   // the moments when two or more relays were waiting at once — each relay polls one at a time, so overlap means more than one relay program is running
/** How many relay programs seem to be running: the most polls waiting at the same time during the last 2 minutes (1 when only one is). */
export const relayCopies = () => { const t = Date.now() - 120_000; while (overlaps.length && overlaps[0] < t) overlaps.shift(); return overlaps.length ? 2 : relayOnline() ? 1 : 0; };

export async function pollJobs(waitMs: number): Promise<{ id: string; host: string; port: number; data: string; timeoutMs: number }[]> {
  openPolls++; if (openPolls >= 2) overlaps.push(Date.now());
  try { return await pollInner(waitMs); } finally { openPolls--; }
}
async function pollInner(waitMs: number): Promise<{ id: string; host: string; port: number; data: string; timeoutMs: number }[]> {
  lastSeen = Date.now();
  if (!pending().length && waitMs > 0) {
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => { wake = wake.filter((f) => f !== done); resolve(); }, waitMs);
      const done = () => { clearTimeout(t); resolve(); };
      wake.push(done);
    });
  }
  lastSeen = Date.now();
  const out = pending();
  out.forEach((j) => { j.taken = true; });
  return out.map((j) => ({ id: j.id, host: j.host, port: j.port, data: j.data, timeoutMs: j.timeoutMs }));
}

export function finishJob(id: string, ok: boolean, error?: string | null) {
  const j = jobs.get(id); if (!j) return false;
  clearTimeout(j.timer); jobs.delete(id);
  ok ? j.resolve() : j.reject(new Error(String(error || 'Printer did not answer').slice(0, 200)));
  return true;
}
