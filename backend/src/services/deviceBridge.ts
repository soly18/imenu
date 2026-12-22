import crypto from 'crypto';

/**
 * Built-in printers: a terminal (e.g. the Wintec scale terminal) has a printer inside it that only the app running on that terminal can reach.
 * A printer whose address is "terminal:<id>" is that printer. The server queues the job here; the app on terminal <id> asks for jobs
 * (long polling, like the print relay), prints them through its native plugin and reports back. Jobs live in memory only: whoever printed
 * is waiting for the result, and a bon nobody printed is marked "not printed" with a Print again button.
 */
type Job = { id: string; terminalId: number; data: string; taken: boolean; resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
const jobs = new Map<string, Job>();
const seen = new Map<number, number>();
const waiters = new Map<number, (() => void)[]>();

export const deviceOnline = (terminalId: number) => Date.now() - (seen.get(terminalId) || 0) < 45_000;
export const onlineTerminals = () => [...seen.entries()].filter(([, t]) => Date.now() - t < 45_000).map(([id]) => id);

export function deviceSend(terminalId: number, data: Buffer, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { jobs.delete(id); reject(new Error('The built-in printer did not answer (timeout)')); }, timeoutMs + 25_000);
    jobs.set(id, { id, terminalId, data: data.toString('base64'), taken: false, resolve, reject, timer });
    const w = waiters.get(terminalId) || []; waiters.delete(terminalId); w.forEach((f) => f());
  });
}

const pendingFor = (tid: number) => [...jobs.values()].filter((j) => j.terminalId === tid && !j.taken);

export async function devicePoll(terminalId: number, waitMs: number): Promise<{ id: string; data: string }[]> {
  seen.set(terminalId, Date.now());
  if (!pendingFor(terminalId).length && waitMs > 0) {
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(t); resolve(); };
      const t = setTimeout(() => { waiters.set(terminalId, (waiters.get(terminalId) || []).filter((f) => f !== done)); resolve(); }, waitMs);
      waiters.set(terminalId, [...(waiters.get(terminalId) || []), done]);
    });
  }
  seen.set(terminalId, Date.now());
  const out = pendingFor(terminalId);
  out.forEach((j) => { j.taken = true; });
  return out.map((j) => ({ id: j.id, data: j.data }));
}

export function deviceFinish(id: string, terminalId: number, ok: boolean, error?: string | null) {
  const j = jobs.get(id); if (!j || j.terminalId !== terminalId) return false;
  clearTimeout(j.timer); jobs.delete(id);
  ok ? j.resolve() : j.reject(new Error(String(error || 'The built-in printer failed').slice(0, 200)));
  return true;
}
