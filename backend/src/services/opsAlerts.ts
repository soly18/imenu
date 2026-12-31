import os from 'os';
import { pool } from '../db/connection';
import { relayConfigured, relayOnline, relayLastSeenSec, relayCopies } from './printRelay';
import { loadSettings, sendMessage, normalizePhone } from './messaging';

/**
 * Alerts to the super admin (the owner of the system) when something that stops the restaurant from working breaks — today: printing.
 *  - a printer that fails again and again (the bons do not come out), and
 *  - the print relay of the restaurant that was connected and is not any more.
 * One SMS says WHICH client (name, legal name, tax id, phone, address), WHICH problem and since when; another says when it is solved.
 * The same problem is repeated only every `repeat_min` minutes, so a long outage does not flood the phone.
 */
const SERVER_START = Date.now();
const e2 = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => `${e2(d.getDate())}.${e2(d.getMonth() + 1)} ${e2(d.getHours())}:${e2(d.getMinutes())}`;
const TZ = process.env.TZ_NAME || 'Asia/Jerusalem';
const nowText = () => new Date().toLocaleString('he-IL', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' });

export interface OpsSettings { enabled: boolean; phones: string[]; failCount: number; failWindowMin: number; relayGraceMin: number; repeatMin: number; relayEverSeen: boolean }
export async function loadOps(): Promise<OpsSettings> {
  const [[r]]: any = await pool.execute('SELECT * FROM ops_alert_settings WHERE id = 1');
  return {
    enabled: r ? !!r.enabled : false, phones: String(r?.phones || '').split(/[,\s;]+/).filter(Boolean),
    failCount: Number(r?.fail_count || 3), failWindowMin: Number(r?.fail_window_min || 10), relayGraceMin: Number(r?.relay_grace_min || 3), repeatMin: Number(r?.repeat_min || 120),
    relayEverSeen: !!r?.relay_last_seen,
  };
}
export async function saveOps(s: { enabled: boolean; phones: string[] }) {
  const phones = s.phones.map((p) => normalizePhone(p)?.local).filter(Boolean).slice(0, 5).join(',');
  await pool.execute('INSERT INTO ops_alert_settings (id, enabled, phones) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), phones = VALUES(phones)', [s.enabled ? 1 : 0, phones]);
}

/** Everything the super admin needs to know to call the client. */
export async function clientText(branchId: number): Promise<string> {
  const [[b]]: any = await pool.execute('SELECT name, legal_name, tax_id, phone, address, email FROM branches WHERE id = ?', [branchId]);
  if (!b) return `לקוח #${branchId}`;
  return [`לקוח: ${b.name}${b.legal_name && b.legal_name !== b.name ? ` (${b.legal_name})` : ''}${b.tax_id ? ` · ח.פ ${b.tax_id}` : ''}`,
    b.phone ? `טלפון: ${b.phone}` : '', b.address ? `כתובת: ${b.address}` : '', b.email ? `מייל: ${b.email}` : ''].filter(Boolean).join('\n');
}
const serverText = () => `שרת: ${os.hostname()}${process.env.PUBLIC_URL ? ` · ${process.env.PUBLIC_URL.replace(/^https?:\/\//, '')}` : ''}`;

/** Sends one SMS per phone, through the gateway of the affected client, else of the first client that has one. */
async function sendSms(text: string, preferBranch?: number): Promise<{ ok: boolean; response: string }> {
  const ops = await loadOps();
  if (!ops.phones.length) return { ok: false, response: 'no phone set' };
  const [bs]: any = await pool.execute('SELECT id FROM branches ORDER BY id');
  const order: number[] = [...(preferBranch ? [preferBranch] : []), ...bs.map((b: any) => b.id)];
  let gw: number | null = null;
  for (const b of order) { if ((await loadSettings(b)).smsOn) { gw = b; break; } }
  if (gw == null) return { ok: false, response: 'sms sending is switched off on this server (Back Office → Messaging)' };
  const res: string[] = []; let ok = false;
  for (const p of ops.phones) {
    const r = await sendMessage(gw, 'sms', p, text).catch((e: any) => ({ ok: false, status: 0, response: String(e?.message || e) }));
    ok = ok || r.ok; res.push(`${p}: ${r.ok ? 'sent' : r.response.slice(0, 80)}`);
  }
  return { ok, response: res.join(' | ') };
}

/** Opens (or repeats) an alert for `key`; sends the SMS the first time and then every repeat_min minutes. */
async function raise(key: string, branchId: number | null, kind: string, title: string, body: string) {
  const ops = await loadOps(); if (!ops.enabled) return;
  const [[a]]: any = await pool.execute('SELECT id, TIMESTAMPDIFF(MINUTE, last_sent_at, NOW()) AS since FROM ops_alerts WHERE alert_key = ? AND resolved_at IS NULL ORDER BY id DESC LIMIT 1', [key]);
  if (a && Number(a.since) < ops.repeatMin) return;
  const text = `⚠️ iMenu25 – ${title}\n${body}\n${serverText()}\n${nowText()}`;
  const r = await sendSms(text, branchId ?? undefined);
  console.warn(`[ops-alert] ${key}: ${title} → ${r.ok ? 'SMS sent' : 'NOT SENT: ' + r.response}`);
  if (a) await pool.execute('UPDATE ops_alerts SET last_sent_at = NOW(), repeats = repeats + 1, send_response = ? WHERE id = ?', [r.response.slice(0, 250), a.id]);
  else await pool.execute('INSERT INTO ops_alerts (alert_key, branch_id, kind, title, detail, send_response, last_sent_at) VALUES (?,?,?,?,?,?,NOW())', [key, branchId, kind, title, body.slice(0, 1500), r.response.slice(0, 250)]);
}
/** Closes the alert for `key` and tells the super admin it is over (only if one was opened). */
async function clear(key: string, branchId: number | null, body: string) {
  const [[a]]: any = await pool.execute('SELECT id, title, TIMESTAMPDIFF(MINUTE, opened_at, NOW()) AS mins FROM ops_alerts WHERE alert_key = ? AND resolved_at IS NULL ORDER BY id DESC LIMIT 1', [key]);
  if (!a) return;
  await pool.execute('UPDATE ops_alerts SET resolved_at = NOW() WHERE id = ?', [a.id]);
  const ops = await loadOps(); if (!ops.enabled) return;
  const r = await sendSms(`✅ iMenu25 – הבעיה נפתרה (${a.mins} דק')\n${a.title}\n${body}\n${nowText()}`, branchId ?? undefined);
  console.warn(`[ops-alert] ${key}: resolved → ${r.ok ? 'SMS sent' : 'NOT SENT: ' + r.response}`);
}

// ── printers: what every attempt to print reported ──
const seen = new Map<string, { fails: number[]; lastOk: number; lastErr: string }>();
export function notePrint(address: string, ok: boolean, err?: string) {
  const k = address.trim().toLowerCase(); let s = seen.get(k);
  if (!s) { s = { fails: [], lastOk: 0, lastErr: '' }; seen.set(k, s); }
  if (ok) { s.lastOk = Date.now(); s.fails = []; } else { s.fails.push(Date.now()); s.lastErr = String(err || 'error').slice(0, 120); if (s.fails.length > 50) s.fails.shift(); }
}

async function checkPrinters(ops: OpsSettings) {
  const [[rl]]: any = await pool.execute("SELECT id FROM ops_alerts WHERE alert_key = 'relay' AND resolved_at IS NULL LIMIT 1");   // the relay alert already says nothing prints: no extra message per printer
  const horizon = Date.now() - ops.failWindowMin * 60_000;
  for (const [addr, s] of seen) {
    const recent = s.fails.filter((t) => t >= horizon);
    const [ps]: any = await pool.execute('SELECT id, branch_id AS b, name FROM printers WHERE LOWER(address) = ? AND is_active = 1', [addr]);
    const p = ps[0];
    const key = `printer:${addr}`;
    if (recent.length >= ops.failCount && s.lastOk < recent[0]) {
      if (rl) continue;
      const where = p ? await clientText(p.b) : 'לקוח: (מדפסת שאינה מוגדרת בלקוח)';
      await raise(key, p?.b ?? null, 'printer', 'תקלת הדפסה', `${where}\nמדפסת: ${p?.name || '?'} (${addr})\nשגיאה: ${s.lastErr}\n${recent.length} כשלונות ב-${ops.failWindowMin} דק'`);
    } else if (s.lastOk > (s.fails[s.fails.length - 1] || 0)) {
      await clear(key, p?.b ?? null, `מדפסת: ${p?.name || addr}`);
    }
  }
}

async function checkRelay(ops: OpsSettings) {
  if (!relayConfigured()) return;
  if (relayOnline()) {   // remember that this site really uses a relay (a server inside the restaurant has none and must not be alarmed)
    await pool.execute('INSERT INTO ops_alert_settings (id, relay_last_seen) VALUES (1, NOW()) ON DUPLICATE KEY UPDATE relay_last_seen = NOW()');
    await clear('relay', null, 'ממסר ההדפסה מחובר שוב');
    if (relayCopies() >= 2) {   // two relay programs are running (two windows, or a PC and a service): each takes jobs, so a stopped one hides a problem
      const [bs2]: any = await pool.execute("SELECT DISTINCT b.id FROM branches b JOIN printers p ON p.branch_id = b.id AND p.is_active = 1 AND p.kind = 'network' ORDER BY b.id");
      await raise('relay-multi', bs2[0]?.id ?? null, 'relay', 'יותר ממופע אחד של ממסר ההדפסה רץ', `מחוברים כרגע לפחות 2 ממסרי הדפסה לאותו שרת.\n${bs2[0] ? await clientText(bs2[0].id) : ''}`);
    } else await clear('relay-multi', null, 'רץ ממסר הדפסה אחד');
    return;
  }
  if (!ops.relayEverSeen) return;
  const lastSeenSec = relayLastSeenSec();
  const offlineSec = lastSeenSec != null ? lastSeenSec : Math.round((Date.now() - SERVER_START) / 1000);
  if (offlineSec < ops.relayGraceMin * 60) return;
  const [bs]: any = await pool.execute("SELECT DISTINCT b.id FROM branches b JOIN printers p ON p.branch_id = b.id AND p.is_active = 1 AND p.kind = 'network' ORDER BY b.id");
  const clients: string[] = [];
  for (const b of bs.slice(0, 4)) clients.push(await clientText(b.id));
  const more = bs.length > 4 ? `\n(ועוד ${bs.length - 4} לקוחות על השרת)` : '';
  await raise('relay', bs[0]?.id ?? null, 'relay', 'ממסר ההדפסה לא מחובר', `אף מדפסת במסעדה לא מקבלת הדפסות. לא נראה כבר ${Math.round(offlineSec / 60)} דק'.\n${clients.join('\n—\n')}${more}`);
}

let timer: NodeJS.Timeout | null = null;
export function startOpsWatch() {
  if (timer) return;
  timer = setInterval(async () => {
    try { const ops = await loadOps(); await checkRelay(ops); await checkPrinters(ops); } catch (e: any) { console.warn('ops watch failed:', String(e?.message || e).slice(0, 150)); }
  }, 60_000);
}

/** A test message, so the super admin knows the phone and the gateway work. */
export async function testAlert(branchId: number) {
  const r = await sendSms(`🔔 iMenu25 – בדיקת התראות\n${await clientText(branchId)}\n${serverText()}\n${nowText()}`, branchId);
  return r;
}
export async function recentAlerts() {
  const [rows]: any = await pool.execute('SELECT a.id, a.kind, a.title, a.detail, a.opened_at AS openedAt, a.resolved_at AS resolvedAt, a.repeats, a.send_response AS sendResponse, b.name AS branchName FROM ops_alerts a LEFT JOIN branches b ON b.id = a.branch_id ORDER BY a.id DESC LIMIT 30');
  return rows;
}
