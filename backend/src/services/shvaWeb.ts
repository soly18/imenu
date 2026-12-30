import https from 'https';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pool } from '../db/connection';
import type { ChargeReq, ChargeRes } from './cardTerminals';
import { explainShva, unknownText } from './shvaMessages';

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
/** a numeric result: NaN when the tag is missing or empty (never 0, so a SOAP fault or a half answer can not look like success) */
const numTag = (xml: string, name: string): number => { const t = tag(xml, name).trim(); return t === '' ? NaN : Number(t); };
const tag = (xml: string, name: string): string => { const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i').exec(xml); return m ? m[1] : ''; };

function urlOf(cfg: Record<string, any>) {
  const custom = String(cfg.baseUrl || '').trim();
  if (custom) return custom;
  return ENV_URL[cfg.environment === 'production' ? 'production' : 'test'][cfg.access === 'certificate' ? 'certificate' : 'fixed_ip'];
}

/** A readable transcript of one Shva call (for Shva support). Passwords are masked, the certificate password is never written. */
let trace: string[] | null = null;
const T = (line: string) => { if (trace) trace.push(`[${new Date().toISOString()}] ${line}`); };
/** the answer text of AshGenXML: the asmx page names the out parameter xmlOutStr (older guide: Output) */
const outTag = (resp: string): string => tag(resp, 'xmlOutStr') || tag(resp, 'Output');
const mask = (x: string) => x
  .replace(/<(Password|OldPassword|NewPassword)>([^<]*)<\/\1>/gi, (_m, k, v) => `<${k}>****(${v.length} chars)</${k}>`)
  // card data (also inside the escaped <Input> text): only the last 4 digits of a card number survive; CVV, ID, phone, sale records are removed
  .replace(/(<|&lt;)(ClientInputPan|pan)(>|&gt;)([^<&]*)(<|&lt;)\/\2(>|&gt;)/gi, (_m, a, k, b, v, c, d) => `${a}${k}${b}************${String(v).replace(/\D/g, '').slice(-4)}${c}/${k}${d}`)
  .replace(/(<|&lt;)(Cvv2|Id|Cellular|tranRecord|track2|DATA)(>|&gt;)([^<&]*)(<|&lt;)\/\2(>|&gt;)/gi, (_m, a, k, b, v, c, d) => `${a}${k}${b}[removed ${String(v).length} chars]${c}/${k}${d}`);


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
    let connected = false;                                                      // true once the TLS connection to Shva stood: a failure after this point leaves the result of a charge unknown
    const req = https.request(opts, (res) => {
      T(`<-- HTTP ${res.statusCode} ${res.statusMessage || ''}`); if (trace) { for (const [k, v] of Object.entries(res.headers)) T(`    ${k}: ${v}`); }
      const chunks: Buffer[] = []; res.on('data', (c) => chunks.push(c));
      res.on('error', (e: any) => { e.afterConnect = true; reject(e); }); res.on('aborted', () => reject(Object.assign(new Error('The answer was cut off'), { code: 'ECONNRESET', afterConnect: true })));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); if (trace) T(`    BODY: ${mask(text).slice(0, 6000)}`); resolve({ status: res.statusCode || 0, text }); });
    });
    req.on('socket', (sock: any) => { if (!sock.connecting && !sock.pending) connected = true; sock.on('secureConnect', () => {
      connected = true;
      try {
        const mine = sock.getCertificate?.() || {}, theirs = sock.getPeerCertificate?.() || {};
        T(`    TLS ${sock.getProtocol?.()} ${sock.getCipher?.()?.name || ''}; from ${sock.localAddress} to ${sock.remoteAddress}:${sock.remotePort}`);
        T(`    our client certificate: ${mine.subject ? `CN=${mine.subject.CN} serial=${mine.serialNumber} valid ${mine.valid_from} → ${mine.valid_to}` : 'NONE SENT'}`);
        T(`    Shva server certificate: CN=${theirs.subject?.CN || '?'} issuer=${theirs.issuer?.CN || '?'} valid to ${theirs.valid_to || '?'}`);
      } catch { /* informational only */ }
    }); });
    req.on('timeout', () => { T('    TIMEOUT'); req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); });
    req.on('error', (e: any) => { T(`    ERROR ${e?.code || ''} ${e?.message || ''}`); e.afterConnect = connected; reject(e); });    // e never contains the request body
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
  const money = method === 'AshGenXML';                                          // a charge or a reversal: if the answer is lost we cannot know what happened
  try { r = await httpsCall(cfg, url, 'POST', { 'content-type': 'text/xml; charset=utf-8', SOAPAction: `"${ns}${ns.endsWith('/') ? '' : '/'}${method}"`, 'content-length': String(Buffer.byteLength(body)) }, body, ms); }
  catch (e: any) {
    if (e?.code === 'BAD_CONFIG') throw e;
    if (money && e?.afterConnect) throw Object.assign(new Error('UNKNOWN RESULT — no answer from Shva'), { code: 'UNKNOWN_RESULT' });
    throw Object.assign(new Error(e?.code === 'ETIMEDOUT' ? 'No answer from Shva. Check the connection and try again' : 'Cannot reach Shva'), { code: 'TERMINAL_ERROR' });
  }
  if (r.status >= 400 && !/<(?:\w+:)?Envelope/i.test(r.text)) {
    if (money && [502, 503, 504].includes(r.status)) throw Object.assign(new Error(`UNKNOWN RESULT — Shva gateway answered HTTP ${r.status}`), { code: 'UNKNOWN_RESULT' });
    throw Object.assign(new Error(`Shva answered HTTP ${r.status}`), { code: 'TERMINAL_ERROR' });
  }
  return r.text;
}

const creds = (cfg: Record<string, any>): [string, string][] => [['MerchantNumber', cleanDigits(cfg.merchantNumber, 10).padStart(10, '0')], ['UserName', String(cfg.userName || '')], ['Password', String(cfg.password || '')]];
/** Shva: every function except ChangePassword needs the client certificate when the access is "certificate" */
function needCert(cfg: Record<string, any>) {
  if (cfg.access === 'certificate' && !String(cfg.clientCertFile || '').trim()) throw Object.assign(new Error('Access is "certificate": fill the certificate file (.pfx, on the server) and its password in the terminal settings'), { code: 'BAD_CONFIG' });
}
/** A transcript of every call of a charge, cancel, test or deposit (card data masked), saved as shva-charge-….log for Shva support */
let lastChargeLogFile: string | null = null;
function traceHeader(cfg: Record<string, any>) {
  T(`environment=${cfg.environment || 'test'} access=${cfg.access || 'fixed_ip'} url=${urlOf(cfg)}`);
  T(`merchantNumber=${cleanDigits(cfg.merchantNumber, 10).padStart(10, '0')} userName=${String(cfg.userName || '')} termNo=${String(cfg.termNo || '')}`);
  let readable = '(not used)'; if (cfg.access === 'certificate') { try { fs.accessSync(String(cfg.clientCertFile || '')); readable = 'file found'; } catch { readable = 'FILE NOT FOUND / NOT READABLE'; } }
  T(`certificate file=${cfg.access === 'certificate' ? String(cfg.clientCertFile || '(none)') : '(not used)'} [${readable}] certificate password=${cfg.clientCertPass ? 'set' : 'EMPTY'}; Node ${process.version}`);
}
async function traced<R>(kind: string, cfg: Record<string, any> | null, fn: () => Promise<R>): Promise<R> {
  if (trace) return fn();
  trace = []; T(`Shva ${kind} — diagnostic log (card data and passwords are masked)`); if (cfg) traceHeader(cfg);
  try { const r = await fn(); T(`RESULT ${JSON.stringify(r, (k, v) => (k === 'slip' || k === 'token' ? undefined : v)).slice(0, 600)}`); return r; }
  catch (e: any) { T(`EXCEPTION code=${e?.code || ''}: ${String(e?.message || e)}`); throw e; }
  finally {
    const file = path.join(shvaLogDir(), `shva-charge-${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
    try { fs.writeFileSync(file, trace!.join('\r\n') + '\r\n', 'utf8'); lastChargeLogFile = file; } catch { /* diagnostics only */ }
    trace = null;
  }
}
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
export function shvaKeyedCharge(r: ChargeReq): Promise<ChargeRes> { return traced('charge', r.cfg, () => keyedChargeInner(r)); }
async function keyedChargeInner(r: ChargeReq): Promise<ChargeRes> {
  const { cfg, amount, installments, keyed: k } = r; const n = Math.max(1, installments);
  needCreds(cfg); needCert(cfg);
  if (!k) throw Object.assign(new Error('No card details'), { code: 'BAD_CARD' });
  const pan = cleanDigits(k.cardNumber, 19), mmyy = cleanDigits(k.expMMYY, 4), yymm = mmyy.slice(2) + mmyy.slice(0, 2);
  const agorot = Math.round(amount * 100);
  const f: [string, string][] = [['TermNo', cleanDigits(cfg.termNo || '001', 3).padStart(3, '0')], ['ClientInputPan', pan], ['ExpirationDate', yymm], ['PanEntryMode', '50'], ['TranType', '01'],
    ['Amount', String(agorot)], ['Currency', '376'], ['CreditTerms', n > 1 ? '8' : '1']];
  const cvv = cleanDigits(k.cvv, 4), id = cleanDigits(k.holderId, 9), ph = cleanDigits(k.phone, 15);
  if (cvv) f.push(['Cvv2', cvv]);
  const eci = cleanDigits(cfg.eci, 2); if (eci) f.push(['Eci', eci]);      // only for terminals Shva set up as e-commerce (answer 385 without it)
  if (id) f.push(['Id', id.padStart(9, '0')]);
  if (ph) f.push(['Cellular', ph]);
  if (n > 1) { const other = Math.floor(agorot / n), first = agorot - (n - 1) * other; f.push(['FirstPayment', String(first)], ['NotFirstPayment', String(other)], ['NoPayments', String(n - 1)]); }
  const input = `<Request>${f.map(([a, b]) => `<${a}>${esc(b)}</${a}>`).join('')}</Request>`;
  const resp = await soap(cfg, 'AshGenXML', [...creds(cfg), ['xmlStr', input]], Math.max(30, Number(cfg.timeout) || 60) * 1000);
  const code = numTag(resp, 'AshGenXMLResult');
  const out = unesc(outTag(resp));
  if (code === 280) throw Object.assign(new Error('UNKNOWN RESULT — Shva timed out (280)'), { code: 'UNKNOWN_RESULT' });            // Shva itself waited too long: the charge may or may not have gone through
  if (!out) throw Object.assign(new Error(isNaN(code) ? explainShva(255, '', r.lang) : explainShva(code, '', r.lang)), { code: 'TERMINAL_ERROR' });
  const status = numTag(out, 'ashStatus'), des = unesc(tag(out, 'ashStatusDes')).trim();
  const ok = code === 0 && status === 0;
  const last4 = cleanDigits(tag(out, 'pan')).slice(-4) || pan.slice(-4);
  const tran = tag(out, 'tranRecord').trim();
  let message = ok ? 'Approved' : explainShva(isNaN(status) ? code : (status || code), des, r.lang);
  if (!ok && des && !message.includes(des)) message += ` · ${des.slice(0, 120)}`;             // Shva's own words too, so support can see what was wrong
  if (ok && tran) {
    try {
      await pool.execute('INSERT INTO shva_trans (branch_id, terminal_id, card_payment_id, tran_enc, uid, rrn, auth_manpik, auth_code_manpik, amount_agorot, credit_terms, tran_type) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [r.branchId ?? null, r.terminalRowId ?? null, r.cardPaymentId ?? null, seal(tran), tag(out, 'uid').trim().slice(0, 40) || null, tag(out, 'rrn').trim().slice(0, 30) || null, tag(out, 'authManpikNo').trim().slice(0, 12) || null,
          tag(out, 'authCodeManpik').trim().slice(0, 4) || null, agorot, n > 1 ? '8' : '1', '01']);
    }
    catch { console.error('shva: the deposit record of an approved charge could not be saved (card payment', r.cardPaymentId, ')'); message = 'Approved — but the deposit record was not saved: tell a manager'; }
  } else if (ok) { console.error('shva: approved charge without a TranRecord (card payment', r.cardPaymentId, ')'); message = 'Approved — but Shva sent no deposit record: tell a manager'; }
  return { approved: ok, txnId: tag(out, 'uid') || undefined, authCode: tag(out, 'authManpikNo').trim() || tag(out, 'authSolekNo').trim() || undefined, last4: /^\d{4}$/.test(last4) ? last4 : undefined,
    brand: unesc(tag(out, 'cardName')).trim() || undefined, installments: n, message,
    slip: ok ? { extra: { Terminal: tag(out, 'terminalName').trim(), Reference: tag(out, 'rrn').trim(), Voucher: tag(out, 'termSeq').trim() } } : undefined };
}

/**
 * Cancel an approved charge that was not deposited yet: Shva's "initiated reversal" message (Mti 420, guide 7.14) releases the hold on the
 * customer's card, and the sale record is never sent in the nightly deposit. It is first put on HOLD, so the deposit can not take it
 * while the reversal is running or if it fails (a manager can then try again).
 */
export function shvaCancel(cardPaymentId: number, language?: string): Promise<{ ok: boolean; message: string; code?: string }> { return traced('cancel', null, () => cancelInner(cardPaymentId, language)); }
async function cancelInner(cardPaymentId: number, language?: string): Promise<{ ok: boolean; message: string; code?: string }> {
  const [[t]]: any = await pool.execute('SELECT * FROM shva_trans WHERE card_payment_id = ? ORDER BY id DESC LIMIT 1', [cardPaymentId]);
  if (!t) return { ok: false, code: 'NO_RECORD', message: 'There is no Shva record for this charge' };
  if (t.status === 'cancelled') return { ok: true, message: 'Already cancelled' };
  if (t.status === 'sent') return { ok: false, code: 'ALREADY_DEPOSITED', message: 'This charge was already deposited at Shva. It can only be refunded, not cancelled' };
  if (t.status === 'bad') return { ok: false, code: 'NO_RECORD', message: 'Shva refused this record at the deposit' };
  const [[term]]: any = await pool.execute('SELECT config FROM card_terminals WHERE id = ?', [t.terminal_id]);
  let cfg: Record<string, any> = {}; try { cfg = typeof term?.config === 'string' ? JSON.parse(term.config || '{}') : (term?.config || {}); } catch { /* empty */ }
  needCreds(cfg); needCert(cfg); traceHeader(cfg);
  await pool.execute("UPDATE shva_trans SET status = 'hold' WHERE id = ? AND status IN ('pending','hold')", [t.id]);
  const amount = String(t.amount_agorot ?? '');
  if (!/^\d+$/.test(amount) || !t.uid) return { ok: false, code: 'NO_RECORD', message: 'The original approval data of this charge is missing: ask Shva to cancel it' };
  const f: [string, string][] = [['TermNo', cleanDigits(cfg.termNo || '001', 3).padStart(3, '0')], ['Mti', '420'], ['CreditTerms', String(t.credit_terms || '1')], ['TranType', String(t.tran_type || '01')],
    ['Amount', amount], ['Currency', '376'], ['PanEntryMode', '50'], ['OriginalUid', String(t.uid)], ['OriginalAmount', amount]];
  if (t.rrn) f.push(['RRN', String(t.rrn)]);
  if (t.auth_manpik) f.push(['OriginalAuthNum', String(t.auth_manpik)]);
  if (t.auth_code_manpik) f.push(['OriginalAuthorizationCodeManpik', String(t.auth_code_manpik)]);
  const input = `<Request>${f.map(([a, b]) => `<${a}>${esc(b)}</${a}>`).join('')}</Request>`;
  let resp: string;
  try { resp = await soap(cfg, 'AshGenXML', [...creds(cfg), ['xmlStr', input]], Math.max(30, Number(cfg.timeout) || 60) * 1000); }
  catch (e: any) { return { ok: false, code: e?.code === 'UNKNOWN_RESULT' ? 'UNKNOWN_RESULT' : 'TERMINAL_ERROR', message: e?.code === 'UNKNOWN_RESULT' ? unknownText(language) : String(e?.message || e) }; }
  const code = numTag(resp, 'AshGenXMLResult'), out = unesc(outTag(resp)), status = numTag(out, 'ashStatus');
  if (code === 0 && (status === 0 || status === 777)) {
    await pool.execute("UPDATE shva_trans SET status = 'cancelled', tran_enc = '' WHERE id = ?", [t.id]);
    return { ok: true, message: 'Cancelled at Shva' };
  }
  return { ok: false, code: 'REFUSED', message: explainShva(isNaN(status) ? code : (status || code), unesc(tag(out, 'ashStatusDes')).trim(), language) };
}

/** Does Shva accept the merchant number / user / password? (asks for the terminal's own data: nothing is charged) */
export function shvaTest(cfg: Record<string, any>): Promise<{ ok: boolean; message: string }> { return traced('test', cfg, () => testInner(cfg)); }
async function testInner(cfg: Record<string, any>): Promise<{ ok: boolean; message: string }> {
  try {
    needCreds(cfg); needCert(cfg);
    const resp = await soap(cfg, 'GetTerminalData', [...creds(cfg)], 30000);
    const code = numTag(resp, 'GetTerminalDataResult'), xml = unesc(tag(resp, 'TermDataXML'));
    if (code === 0) return { ok: true, message: `Shva accepted the terminal${tag(xml, 'TerminalName') ? ': ' + tag(xml, 'TerminalName') : ''} (${cfg.environment === 'production' ? 'production' : 'TEST environment'})` };
    return { ok: false, message: `Shva refused (code ${isNaN(code) ? '?' : code}). Check the merchant number, user name and password (a first password must be changed with Shva's ChangePassword)` };
  } catch (e: any) { return { ok: false, message: String(e?.message || e) }; }
}

/** Shva's ChangePassword. The new password must mix digits with letters/symbols (! @ # $ * ^). Returns the Shva code. */
export async function shvaChangePassword(cfg: Record<string, any>, newPassword: string): Promise<{ ok: boolean; message: string }> {
  try {
    needCreds(cfg);
    // the rules of Shva's guide (section 4.2.7): digits mixed with letters/symbols, the only symbols allowed are ! @ ^ * $ #. No length rule is documented, so Shva decides on length
    if (!/^[A-Za-z0-9!@#$*^]{2,30}$/.test(newPassword) || !/\d/.test(newPassword) || !/[A-Za-z!@#$*^]/.test(newPassword))
      return { ok: false, message: 'The new password: digits mixed with letters and/or ! @ # $ * ^ (no other characters, no spaces)' };
    if (newPassword === String(cfg.password)) return { ok: false, message: 'The new password must be different from the current one' };
    const resp = await soap(cfg, 'ChangePassword', [['MerchantNumber', cleanDigits(cfg.merchantNumber, 10).padStart(10, '0')], ['UserName', String(cfg.userName)], ['Password', String(cfg.password)], ['NewPassword', newPassword]], 30000);
    const code = numTag(resp, 'ChangePasswordResult');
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
export function shvaDeposit(terminalId: number): Promise<{ ok: boolean; sent: number; bad: number; message: string }> { return traced('deposit', null, () => depositInner(terminalId)); }
async function depositInner(terminalId: number): Promise<{ ok: boolean; sent: number; bad: number; message: string }> {
  const [[t]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ?', [terminalId]);
  if (!t) return { ok: false, sent: 0, bad: 0, message: 'No such terminal' };
  let cfg: Record<string, any> = {}; try { cfg = typeof t.config === 'string' ? JSON.parse(t.config || '{}') : (t.config || {}); } catch { /* empty */ }
  try { needCreds(cfg); needCert(cfg); traceHeader(cfg); } catch (e: any) { return { ok: false, sent: 0, bad: 0, message: e.message }; }
  const [rows]: any = await pool.execute("SELECT id, tran_enc, amount_agorot, tran_type FROM shva_trans WHERE terminal_id = ? AND status = 'pending' ORDER BY id LIMIT 500", [terminalId]);
  if (!rows.length) return { ok: true, sent: 0, bad: 0, message: 'Nothing to send' };
  let sent = 0, bad = 0; const totals: string[] = []; let diff = false;
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100), recs: string[] = [];
    for (const r of chunk) { try { recs.push(unseal(r.tran_enc)); } catch { recs.push(''); } }
    const data = recs.filter(Boolean).join(';');
    let resp: string;
    try { resp = await soap(cfg, 'TransEMVEx', [...creds(cfg), ['DATA', data], ['UniqueValue', `imenu${terminalId}x${chunk[0].id}`]], 180000); }
    catch (e: any) { return { ok: false, sent, bad, message: String(e?.message || e) }; }
    const code = numTag(resp, 'TransEMVExResult'), ref = tag(resp, 'RefNumber').trim(), badTrans = unesc(tag(resp, 'BadTrans')).trim();
    if ((code === 0 || code === 262) && ref) {
      const badSet = new Set(badTrans ? badTrans.split(';').filter(Boolean) : []);
      // Shva's own totals of what it received, compared with what we sent (the unit — shekels or agorot — is not in the guide, so both are accepted; the first real deposit shows which one it is)
      const shvaDebit = numTag(resp, 'TotalDebitTransSum'), shvaCredit = numTag(resp, 'TotalCreditTransSum');
      let ourDebit = 0, ourCredit = 0;
      chunk.forEach((c: any, j: number) => { if (!recs[j] || badSet.has(recs[j])) return; const a = Number(c.amount_agorot) || 0; if (String(c.tran_type) === '53') ourCredit += a; else ourDebit += a; });
      const same = (x: number, y: number) => x === y || x === Math.round(y / 100);
      const known = rows.slice(i, i + 100).every((c: any) => c.amount_agorot != null);
      const match = !known || (same(shvaDebit, ourDebit) && same(shvaCredit, ourCredit));
      T(`TOTALS Shva debit=${shvaDebit} credit=${shvaCredit} | ours (agorot) debit=${ourDebit} credit=${ourCredit} | ${match ? 'match' : 'DIFFERENT'} | Report: ${unesc(tag(resp, 'Report')).trim().slice(0, 300)}`);
      totals.push(`Shva totals: debit ${isNaN(shvaDebit) ? '?' : shvaDebit}, credit ${isNaN(shvaCredit) ? '?' : shvaCredit}${match ? '' : ' — DIFFERENT from ours (' + ourDebit + ' / ' + ourCredit + ' agorot): check with Shva'}`);
      if (!match) diff = true;
      for (let j = 0; j < chunk.length; j++) {
        const isBad = recs[j] ? badSet.has(recs[j]) : true;
        await pool.execute(`UPDATE shva_trans SET status = ?, ref_number = ?, sent_at = NOW(), tran_enc = ${isBad ? 'tran_enc' : "''"} WHERE id = ?`, [isBad ? 'bad' : 'sent', ref, chunk[j].id]);
        if (isBad) bad++; else sent++;
      }
    } else return { ok: false, sent, bad, message: `Shva did not accept the deposit (code ${isNaN(code) ? '?' : code})` };
  }
  const tail = totals.length ? ` · ${totals.join(' · ')}` : '';
  return { ok: bad === 0 && !diff, sent, bad, message: (bad ? `${sent} sent, ${bad} refused by Shva — see Shva's report` : `${sent} transaction(s) sent to Shva`) + tail };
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

/** The newest failed-charge log (for Shva support), or null when there is none */
export function latestChargeLog(): { file: string; text: string } | null {
  try {
    const dir = shvaLogDir();
    const names = fs.readdirSync(dir).filter((n) => /^shva-charge-.*\.log$/.test(n)).sort();
    if (!names.length) return null;
    const file = path.join(dir, names[names.length - 1]);
    return { file, text: fs.readFileSync(file, 'utf8') };
  } catch { return null; }
}
