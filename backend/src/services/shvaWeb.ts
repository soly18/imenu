import https from 'https';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pool } from '../db/connection';
import type { ChargeReq, ChargeRes } from './cardTerminals';

/**
 * Shva "Ashrait EMV" over the internet (the WEB service, EMVRequest.asmx): card typed by phone / for delivery orders.
 *  - AshGenXML charges a card that is not present (panEntryMode 50 = phone order) and answers with the approval and a "TranRecord".
 *  - The TranRecord must be sent to Shva (TransEMV) to deposit the money: they are kept ENCRYPTED in `shva_trans` until the deposit
 *    (automatically every night, or the "Send to Shva" button) and removed from readable form for good once Shva accepted them.
 * The card number, expiry and CVV only exist inside the one request. They are never stored or logged.
 */

const ENV_URL: Record<string, Record<string, string>> = {
  production: { fixed_ip: 'https://www.shva-online.co.il/EMVWeb/Prod/EMVRequest.asmx', certificate: 'https://online.shva.co.il/EMVWeb/Prod/EMVRequest.asmx' },
  test: { fixed_ip: 'https://prev.shva.co.il/EMVWeb/Prev/EmvRequest.asmx', certificate: 'https://prevC.shva.co.il/EMVWeb/Prev/EmvRequest.asmx' },
};
const cleanDigits = (s: any, max = 30) => String(s ?? '').replace(/\D/g, '').slice(0, max);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** the text between <name>…</name> (case-insensitive, any namespace prefix) */
const tag = (xml: string, name: string): string => { const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i').exec(xml); return m ? m[1] : ''; };

function urlOf(cfg: Record<string, any>) {
  const custom = String(cfg.baseUrl || '').trim();
  if (custom) return custom;
  return ENV_URL[cfg.environment === 'production' ? 'production' : 'test'][cfg.access === 'certificate' ? 'certificate' : 'fixed_ip'];
}

/** A readable transcript of one Shva call (for Shva support). Passwords are masked, the certificate password is never written. */
let trace: string[] | null = null;
const T = (line: string) => { if (trace) trace.push(`[${new Date().toISOString()}] ${line}`); };
const mask = (x: string) => x.replace(/<(Password|OldPassword|NewPassword)>([^<]*)<\/\1>/gi, (_m, k, v) => `<${k}>****(${v.length} chars)</${k}>`);

function httpsCall(cfg: Record<string, any>, url: string, method: 'GET' | 'POST', headers: Record<string, string>, body: string | null, ms: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== 'https:') return reject(Object.assign(new Error('Shva needs an https address'), { code: 'BAD_CONFIG' }));
    const opts: https.RequestOptions = { method, hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, headers, minVersion: 'TLSv1.2', timeout: ms };
    if (cfg.access === 'certificate' && cfg.clientCertFile) {
      try { opts.pfx = fs.readFileSync(String(cfg.clientCertFile)); opts.passphrase = String(cfg.clientCertPass || ''); }
      catch { return reject(Object.assign(new Error('The Shva certificate file cannot be read on the server'), { code: 'BAD_CONFIG' })); }
    }
    T(`--> ${method} ${url}`); if (trace) { for (const [k, v] of Object.entries(headers)) T(`    ${k}: ${v}`); if (body) T(`    BODY: ${mask(body)}`); }
    const req = https.request(opts, (res) => {
      T(`<-- HTTP ${res.statusCode} ${res.statusMessage || ''}`); if (trace) { for (const [k, v] of Object.entries(res.headers)) T(`    ${k}: ${v}`); }
      const chunks: Buffer[] = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); if (trace) T(`    BODY: ${mask(text).slice(0, 6000)}`); resolve({ status: res.statusCode || 0, text }); });
    });
    req.on('socket', (sock: any) => sock.on('secureConnect', () => {
      try {
        const mine = sock.getCertificate?.() || {}, theirs = sock.getPeerCertificate?.() || {};
        T(`    TLS ${sock.getProtocol?.()} ${sock.getCipher?.()?.name || ''}; from ${sock.localAddress} to ${sock.remoteAddress}:${sock.remotePort}`);
        T(`    our client certificate: ${mine.subject ? `CN=${mine.subject.CN} serial=${mine.serialNumber} valid ${mine.valid_from} → ${mine.valid_to}` : 'NONE SENT'}`);
        T(`    Shva server certificate: CN=${theirs.subject?.CN || '?'} issuer=${theirs.issuer?.CN || '?'} valid to ${theirs.valid_to || '?'}`);
      } catch { /* informational only */ }
    }));
    req.on('timeout', () => { T('    TIMEOUT'); req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); });
    req.on('error', (e: any) => { T(`    ERROR ${e?.code || ''} ${e?.message || ''}`); reject(e); });    // e never contains the request body
    if (body) req.write(body);
    req.end();
  });
}

const nsCache = new Map<string, string>();
async function namespaceOf(cfg: Record<string, any>, url: string): Promise<string> {
  if (cfg.soapNamespace) return String(cfg.soapNamespace);
  const hit = nsCache.get(url); if (hit) return hit;
  let r;
  try { r = await httpsCall(cfg, url + '?WSDL', 'GET', {}, null, 12000); }
  catch (e: any) {
    if (e?.code === 'BAD_CONFIG') throw e;
    throw Object.assign(new Error(e?.code === 'ETIMEDOUT' ? 'No answer from Shva (12 s). Most likely the server\'s public IP is not registered at Shva for this terminal, or it is blocked. Send Shva the IP of the live server' : `Cannot reach Shva (${e?.code || 'network error'})`), { code: 'TERMINAL_ERROR' });
  }
  const m = /targetNamespace="([^"]+)"/i.exec(r.text);
  const ns = m ? m[1] : 'http://tempuri.org/';
  nsCache.set(url, ns); return ns;
}

async function soap(cfg: Record<string, any>, method: string, params: [string, string][], ms: number): Promise<string> {
  const url = urlOf(cfg), ns = await namespaceOf(cfg, url);
  const body = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method} xmlns="${ns}">`
    + params.map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('') + `</${method}></soap:Body></soap:Envelope>`;
  let r;
  try { r = await httpsCall(cfg, url, 'POST', { 'content-type': 'text/xml; charset=utf-8', SOAPAction: `"${ns}${ns.endsWith('/') ? '' : '/'}${method}"`, 'content-length': String(Buffer.byteLength(body)) }, body, ms); }
  catch (e: any) {
    if (e?.code === 'BAD_CONFIG') throw e;
    throw Object.assign(new Error(e?.code === 'ETIMEDOUT' ? 'UNKNOWN RESULT — no answer from Shva. Check with Shva before charging again' : 'Cannot reach Shva'), { code: 'TERMINAL_ERROR' });
  }
  if (r.status >= 400 && !/<(?:\w+:)?Envelope/i.test(r.text)) throw Object.assign(new Error(`Shva answered HTTP ${r.status}`), { code: 'TERMINAL_ERROR' });
  return r.text;
}

const creds = (cfg: Record<string, any>): [string, string][] => [['MerchantNumber', cleanDigits(cfg.merchantNumber, 10).padStart(10, '0')], ['UserName', String(cfg.userName || '')], ['Password', String(cfg.password || '')]];
function needCreds(cfg: Record<string, any>) { if (!cleanDigits(cfg.merchantNumber) || !cfg.userName || !cfg.password) throw Object.assign(new Error('Fill the Shva merchant number, user name and password in the terminal settings'), { code: 'BAD_CONFIG' }); }

// ── encrypted keeping of TranRecords until they are deposited ──
function vaultKey(): Buffer {
  const env = String(process.env.SHVA_TRAN_KEY || '');
  if (/^[0-9a-f]{64}$/i.test(env)) return Buffer.from(env, 'hex');
  const f = path.join(process.cwd(), '.shva-tran.key');
  try { const k = fs.readFileSync(f, 'utf8').trim(); if (/^[0-9a-f]{64}$/i.test(k)) return Buffer.from(k, 'hex'); } catch { /* make one */ }
  const k = crypto.randomBytes(32); fs.writeFileSync(f, k.toString('hex'), { mode: 0o600 }); return k;
}
const seal = (plain: string) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', vaultKey(), iv), enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64'); };
const unseal = (b64: string) => { const b = Buffer.from(b64, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', vaultKey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };

// ── the charge of a typed card (phone order) ──
export async function shvaKeyedCharge(r: ChargeReq): Promise<ChargeRes> {
  const { cfg, amount, installments, keyed: k } = r; const n = Math.max(1, installments);
  needCreds(cfg);
  if (!k) throw Object.assign(new Error('No card details'), { code: 'BAD_CARD' });
  const pan = cleanDigits(k.cardNumber, 19), mmyy = cleanDigits(k.expMMYY, 4), yymm = mmyy.slice(2) + mmyy.slice(0, 2);
  const agorot = Math.round(amount * 100);
  const f: [string, string][] = [['TermNo', cleanDigits(cfg.termNo || '001', 3).padStart(3, '0')], ['ClientInputPan', pan], ['ExpirationDate', yymm], ['PanEntryMode', '50'], ['TranType', '01'],
    ['Amount', String(agorot)], ['Currency', '376'], ['CreditTerms', n > 1 ? '8' : '1']];
  const cvv = cleanDigits(k.cvv, 4), id = cleanDigits(k.holderId, 9), ph = cleanDigits(k.phone, 15);
  if (cvv) f.push(['Cvv2', cvv]);
  if (id) f.push(['Id', id.padStart(9, '0')]);
  if (ph) f.push(['Cellular', ph]);
  if (n > 1) { const other = Math.floor(agorot / n), first = agorot - (n - 1) * other; f.push(['FirstPayment', String(first)], ['NotFirstPayment', String(other)], ['NoPayments', String(n - 1)]); }
  const input = `<Request>${f.map(([a, b]) => `<${a}>${esc(b)}</${a}>`).join('')}</Request>`;
  const resp = await soap(cfg, 'AshGenXML', [...creds(cfg), ['Input', input]], Math.max(30, Number(cfg.timeout) || 60) * 1000);
  const code = Number(tag(resp, 'AshGenXMLResult'));
  const out = unesc(tag(resp, 'Output'));
  if (!out) throw Object.assign(new Error(`Shva gave no answer (code ${isNaN(code) ? '?' : code})`), { code: 'TERMINAL_ERROR' });
  const status = Number(tag(out, 'ashStatus')), des = unesc(tag(out, 'ashStatusDes')).trim();
  const ok = code === 0 && status === 0;
  const last4 = cleanDigits(tag(out, 'pan')).slice(-4) || pan.slice(-4);
  const tran = tag(out, 'tranRecord').trim();
  let message = ok ? 'Approved' : (des || `Declined (${status || code})`);
  if (ok && tran) {
    try { await pool.execute('INSERT INTO shva_trans (branch_id, terminal_id, card_payment_id, tran_enc) VALUES (?, ?, ?, ?)', [r.branchId ?? null, r.terminalRowId ?? null, r.cardPaymentId ?? null, seal(tran)]); }
    catch { console.error('shva: the deposit record of an approved charge could not be saved (card payment', r.cardPaymentId, ')'); message = 'Approved — but the deposit record was not saved: tell a manager'; }
  }
  return { approved: ok, txnId: tag(out, 'uid') || undefined, authCode: tag(out, 'authManpikNo').trim() || tag(out, 'authSolekNo').trim() || undefined, last4: /^\d{4}$/.test(last4) ? last4 : undefined,
    brand: unesc(tag(out, 'cardName')).trim() || undefined, installments: n, message,
    slip: ok ? { extra: { Terminal: tag(out, 'terminalName').trim(), Reference: tag(out, 'rrn').trim(), Voucher: tag(out, 'termSeq').trim() } } : undefined };
}

/** Does Shva accept the merchant number / user / password? (asks for the terminal's own data: nothing is charged) */
export async function shvaTest(cfg: Record<string, any>): Promise<{ ok: boolean; message: string }> {
  try {
    needCreds(cfg);
    const resp = await soap(cfg, 'GetTerminalData', [...creds(cfg)], 30000);
    const code = Number(tag(resp, 'GetTerminalDataResult')), xml = unesc(tag(resp, 'TermDataXML'));
    if (code === 0) return { ok: true, message: `Shva accepted the terminal${tag(xml, 'TerminalName') ? ': ' + tag(xml, 'TerminalName') : ''} (${cfg.environment === 'production' ? 'production' : 'TEST environment'})` };
    return { ok: false, message: `Shva refused (code ${isNaN(code) ? '?' : code}). Check the merchant number, user name and password (a first password must be changed with Shva's ChangePassword)` };
  } catch (e: any) { return { ok: false, message: String(e?.message || e) }; }
}

/** Shva's ChangePassword. The new password must mix digits with letters/symbols (! @ # $ * ^). Returns the Shva code. */
export async function shvaChangePassword(cfg: Record<string, any>, newPassword: string): Promise<{ ok: boolean; message: string }> {
  try {
    needCreds(cfg);
    if (!/^[A-Za-z0-9!@#$*^]{8,16}$/.test(newPassword) || !/\d/.test(newPassword) || !/[A-Za-z!@#$*^]/.test(newPassword))
      return { ok: false, message: 'The new password: 8-16 characters, digits mixed with letters and/or ! @ # $ * ^ (nothing else)' };
    if (newPassword === String(cfg.password)) return { ok: false, message: 'The new password must be different from the current one' };
    const resp = await soap(cfg, 'ChangePassword', [['MerchantNumber', cleanDigits(cfg.merchantNumber, 10).padStart(10, '0')], ['UserName', String(cfg.userName)], ['OldPassword', String(cfg.password)], ['NewPassword', newPassword]], 30000);
    const code = Number(tag(resp, 'ChangePasswordResult'));
    if (code === 0) return { ok: true, message: 'Password changed at Shva' };
    return { ok: false, message: code === 255 ? 'Shva general fault (code 255) — the terminal/user is probably not activated yet on Shva. Contact Shva support.' : `Shva refused the change (code ${isNaN(code) ? '?' : code}). Check the user name and the current password` };
  } catch (e: any) { return { ok: false, message: String(e?.message || e) }; }
}

/** The first-password change, alone, with a full transcript saved to a file that can be sent to Shva support. */
export function shvaLogDir(): string {
  const cands = [process.env.SHVA_LOG_DIR || '', path.resolve(process.cwd(), '..', '..', 'logs'), path.resolve(process.cwd(), 'logs')].filter(Boolean);
  for (const d of cands) { try { fs.mkdirSync(d, { recursive: true }); return d; } catch { /* next */ } }
  return process.cwd();
}
export async function shvaChangePasswordLogged(cfg: Record<string, any>, newPassword: string): Promise<{ ok: boolean; message: string; file: string }> {
  const file = path.join(shvaLogDir(), `shva-changepassword-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  trace = [];
  T('Shva ChangePassword — diagnostic log (passwords are masked)');
  T(`environment=${cfg.environment || 'test'} access=${cfg.access || 'fixed_ip'} url=${urlOf(cfg)}`);
  T(`merchantNumber=${cleanDigits(cfg.merchantNumber, 10).padStart(10, '0')} userName=${String(cfg.userName || '')} termNo=${String(cfg.termNo || '')}`);
  T(`certificate file=${cfg.access === 'certificate' ? String(cfg.clientCertFile || '(none)') : '(not used)'}; Node ${process.version}`);
  let r: { ok: boolean; message: string };
  try { r = await shvaChangePassword(cfg, newPassword); } catch (e: any) { r = { ok: false, message: String(e?.message || e) }; }
  T(`RESULT ok=${r.ok}: ${r.message}`);
  try { fs.writeFileSync(file, trace.join('\r\n') + '\r\n', 'utf8'); } catch { /* the transcript is still returned by the route */ }
  const text = trace.join('\n'); trace = null; lastLog = { file, text };
  return { ...r, file };
}
export let lastLog: { file: string; text: string } | null = null;

// ── deposit (TransEMV) ──
export async function shvaPending(terminalId: number): Promise<number> {
  const [[r]]: any = await pool.execute("SELECT COUNT(*) AS n FROM shva_trans WHERE terminal_id = ? AND status = 'pending'", [terminalId]);
  return Number(r.n);
}
export async function shvaDeposit(terminalId: number): Promise<{ ok: boolean; sent: number; bad: number; message: string }> {
  const [[t]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ?', [terminalId]);
  if (!t) return { ok: false, sent: 0, bad: 0, message: 'No such terminal' };
  let cfg: Record<string, any> = {}; try { cfg = typeof t.config === 'string' ? JSON.parse(t.config || '{}') : (t.config || {}); } catch { /* empty */ }
  try { needCreds(cfg); } catch (e: any) { return { ok: false, sent: 0, bad: 0, message: e.message }; }
  const [rows]: any = await pool.execute("SELECT id, tran_enc FROM shva_trans WHERE terminal_id = ? AND status = 'pending' ORDER BY id LIMIT 500", [terminalId]);
  if (!rows.length) return { ok: true, sent: 0, bad: 0, message: 'Nothing to send' };
  let sent = 0, bad = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100), recs: string[] = [];
    for (const r of chunk) { try { recs.push(unseal(r.tran_enc)); } catch { recs.push(''); } }
    const data = recs.filter(Boolean).join(';');
    let resp: string;
    try { resp = await soap(cfg, 'TransEMVEx', [...creds(cfg), ['DATA', data], ['UniqueValue', `imenu${terminalId}x${chunk[0].id}`]], 180000); }
    catch (e: any) { return { ok: false, sent, bad, message: String(e?.message || e) }; }
    const code = Number(tag(resp, 'TransEMVExResult')), ref = tag(resp, 'RefNumber').trim(), badTrans = unesc(tag(resp, 'BadTrans')).trim();
    if ((code === 0 || code === 262) && ref) {
      const badSet = new Set(badTrans ? badTrans.split(';').filter(Boolean) : []);
      for (let j = 0; j < chunk.length; j++) {
        const isBad = recs[j] ? badSet.has(recs[j]) : true;
        await pool.execute(`UPDATE shva_trans SET status = ?, ref_number = ?, sent_at = NOW(), tran_enc = ${isBad ? 'tran_enc' : "''"} WHERE id = ?`, [isBad ? 'bad' : 'sent', ref, chunk[j].id]);
        if (isBad) bad++; else sent++;
      }
    } else return { ok: false, sent, bad, message: `Shva did not accept the deposit (code ${isNaN(code) ? '?' : code})` };
  }
  return { ok: bad === 0, sent, bad, message: bad ? `${sent} sent, ${bad} refused by Shva — see Shva's report` : `${sent} transaction(s) sent to Shva` };
}

/** every night at about 03:30 the waiting transactions of every Shva terminal are sent */
let lastDay = '';
export function startShvaScheduler() {
  setInterval(async () => {
    const d = new Date(); const day = d.toISOString().slice(0, 10);
    if (day === lastDay || d.getHours() !== 3 || d.getMinutes() < 30) return;
    lastDay = day;
    try {
      const [ts]: any = await pool.execute("SELECT id FROM card_terminals WHERE provider = 'shva_web' AND is_active = 1");
      for (const t of ts) { const r = await shvaDeposit(t.id); if (!r.ok) console.error('shva deposit', t.id, r.message); }
    } catch (e: any) { console.error('shva deposit job', e?.message || e); }
  }, 5 * 60 * 1000).unref();
}
