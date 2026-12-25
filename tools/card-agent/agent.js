'use strict';
/**
 * iMenu25 card agent — runs on a Windows PC in the restaurant, next to the card terminal.
 * It asks the iMenu server for card jobs, runs them on the Verifone terminal through Verifone's PSDK (via PsdkBridge.dll) and sends the result back.
 * The card is read on the terminal. This program never sees a card number, PIN or CVV, and logs none.
 *
 *   node agent.js              normal run
 *   node agent.js --mock       pretend to be a terminal (no DLL needed) — to test the connection to the server
 *
 * Needs for a real run: 32-bit Node.js 18+ (the bridge is a 32-bit DLL), `npm install koffi`, PsdkBridge.dll + PaymentSdk-x86_32.dll in dllDir,
 * the Visual C++ 2015-2022 x86 runtime, Windows 10/11.
 */
const fs = require('fs');
const path = require('path');

const cfgFile = process.argv.find((a) => a.endsWith('.json')) || path.join(__dirname, 'agent.config.json');
const MOCK = process.argv.includes('--mock');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
// Only the server address, this terminal's number and key, and where the DLLs are. Everything about the terminal (Shva number, IP, port, device id …) is read from the
// terminal's properties in iMenu25 — it arrives with every job.
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kv = (text) => { const o = {}; for (const l of String(text).split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0) o[l.slice(0, i)] = l.slice(i + 1); } return o; };

// ───────────────────────── the bridge (real or mock) ─────────────────────────
function loadBridge() {
  if (MOCK) return mockBridge();
  const koffi = require('koffi');
  const lib = koffi.load(path.join(cfg.dllDir, 'PsdkBridge.dll'));
  const S = 'stdcall';
  const f = (name, ret, args) => lib.func(`__stdcall`, name, ret, args);
  const fn = {
    init: f('Psdk_Initialize', 'int', ['str', 'str']), tearDown: f('Psdk_TearDown', 'int', []), isInit: f('Psdk_IsInitialized', 'int', []),
    login: f('Psdk_Login', 'int', ['str', 'str', 'str']), startSession: f('Psdk_StartSession', 'int', ['str', 'str', 'str']), endSession: f('Psdk_EndSession', 'int', []),
    payEx: f('Psdk_StartPaymentEx', 'int', ['int64', 'int64', 'int64', 'str', 'str', 'str', 'str']), voidEx: f('Psdk_VoidEx', 'int', ['int64', 'str', 'str', 'str']),
    query: f('Psdk_QueryTransactions', 'int', ['str', 'str', 'str']), abort: f('Psdk_Abort', 'int', []),
    nextEvent: f('Psdk_NextEvent', 'int', ['_Out_ uint8_t *', 'int']), lastError: f('Psdk_GetLastError', 'int', ['_Out_ uint8_t *', 'int']),
    log: f('Psdk_ConfigureLog', 'int', ['str', 'int64', 'int', 'int']), respond: f('Psdk_RespondToEvent', 'int', ['str', 'int', 'str']),
  };
  const text = (buf, n) => buf.toString('utf8', 0, Math.max(0, n - 1));
  return {
    ...fn,
    nextEventText() { let size = 8192; for (;;) { const b = Buffer.alloc(size); const n = fn.nextEvent(b, size); if (n === 0) return null; if (n > 0) return text(b, n); size = -n + 16; } },
    lastErrorText() { const b = Buffer.alloc(1024); const n = fn.lastError(b, 1024); return n > 0 ? text(b, n) : ''; },
  };
}
function mockBridge() {
  const q = []; let seq = 0; const push = (o) => q.push(Object.entries({ Seq: ++seq, ...o }).map(([k, v]) => `${k}=${v}`).join('\r\n'));
  return {
    init() { setTimeout(() => push({ Kind: 'Status', Type: 'STATUS_INITIALIZED', Status: 0 }), 200); return 0; }, tearDown() { return 0; }, isInit() { return 1; },
    login() { setTimeout(() => push({ Kind: 'Transaction', Type: 'LOGIN_COMPLETED', Status: 0 }), 100); return 0; },
    startSession() { setTimeout(() => push({ Kind: 'Commerce', Type: 'SESSION_STARTED', Status: 0 }), 100); return 0; }, endSession() { return 0; },
    payEx(total) { setTimeout(() => (total % 100 === 13 ? push({ Kind: 'PaymentCompleted', Status: 0, AuthResult: 'DECLINED', Message: 'Declined (mock)' })
      : push({ Kind: 'PaymentCompleted', Status: 0, AuthResult: 'AUTHORIZED', Uid: 'MOCK' + Date.now(), AuthorizationNumber: '0' + Math.floor(Math.random() * 1e6), CardBrand: 'Visa', PanLast4: '1111' })), 1500); return 0; },
    voidEx() { setTimeout(() => push({ Kind: 'PaymentCompleted', Status: 0, AuthResult: 'VOIDED' }), 500); return 0; }, query() { setTimeout(() => push({ Kind: 'TransactionQuery', Status: 0 }), 300); return 0; },
    abort() { return 0; }, respond() { return 0; }, log() { return 0; }, nextEventText() { return q.shift() || null; }, lastErrorText() { return ''; },
  };
}
let _B; const B = new Proxy({}, { get: (_, k) => (_B || (_B = loadBridge()))[k] });   // the Verifone DLL is only loaded when a Verifone terminal needs it

// ───────────────────────── talking to the terminal ─────────────────────────
let ready = false;
const waitEvent = async (match, ms) => {
  const t0 = Date.now();
  for (;;) {
    const raw = B.nextEventText();
    if (raw) {
      const e = kv(raw);
      if (e.NeedsResponse === '1' && e.EventId) B.respond(e.EventId, 1, ''); // receipts/print prompts: accept — the terminal prints
      if (e.Kind === 'Status' && e.Type === 'STATUS_ERROR') throw new Error('Terminal error: ' + (e.Message || 'connection'));
      if (match(e)) return e;
    } else await sleep(100);
    if (Date.now() - t0 > ms) throw Object.assign(new Error('Timeout waiting for the terminal'), { code: 'TIMEOUT' });
  }
};
const check = (code, what) => { if (code !== 0) throw new Error(`${what} failed (${code}) ${B.lastErrorText()}`); };

let connected = '';
async function connect(dev) {
  const shva = dev.shvaTerminalId; const sig = JSON.stringify([dev.connectionType, dev.ip, dev.port, dev.extra, shva]);
  if (ready && sig === connected) return;
  if (ready) { try { B.tearDown(); } catch { /* ignore */ } ready = false; }          // the settings changed: connect again with the new ones
  fs.mkdirSync(path.dirname(cfg.storageFile), { recursive: true });
  B.log(path.join(path.dirname(cfg.storageFile), 'psdk.log'), 5120, 3, cfg.logLevel ?? 3);   // WARN: debug logs hold card data
  const lines = [`DEVICE_CONNECTION_TYPE_KEY=${dev.connectionType || 'tcpip'}`];
  if (dev.ip) lines.push(`DEVICE_ADDRESS_KEY=${dev.ip}`);
  if (dev.port) lines.push(`DEVICE_PORT_KEY=${dev.port}`);
  lines.push(...(dev.extra || []));
  check(B.init(cfg.storageFile, lines.join('\n') + '\n'), 'Initialize');
  await waitEvent((e) => e.Kind === 'Status' && e.Type === 'STATUS_INITIALIZED', 30000);
  check(B.login(shva, null, null), 'Login');
  await waitEvent((e) => e.Type === 'LOGIN_COMPLETED', 20000);
  ready = true; connected = sig;
}
const terminalData = (shva, type, extra) => JSON.stringify({ posPaymentRequestType: type, terminalId: shva, transactionDateTime: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19), ...extra });

function resultOf(e) {
  let cn = {}; try { cn = JSON.parse(e.CustomerNote || '{}'); } catch { /* not JSON */ }
  const r = String(e.AuthResult || '').toUpperCase();
  return { approved: r === 'AUTHORIZED' && String(e.Status || '0') === '0', authResult: r, uid: e.Uid || cn.uid || '', authCode: e.AuthorizationNumber || cn.authorizationNumber || e.AuthCode || '',
    last4: e.PanLast4 || '', brand: e.CardBrand || '', message: e.Message || '' };
}

async function doSale(p) {
  const shva = p.device.shvaTerminalId;
  await connect(p.device);
  check(B.startSession(p.invoice, p.currency || 'ILS', null), 'Start session');
  await waitEvent((e) => e.Type === 'SESSION_STARTED', 20000);
  try {
    const td = terminalData(shva, '01', { creditTerms: p.creditTerms || '1', operation: p.operation || '4' });
    check(B.payEx(p.amountMinor, p.tipMinor || 0, 0, p.currency || 'ILS', td, null, p.localPaymentId || ''), 'Payment');
    const e = await waitEvent((x) => x.Kind === 'PaymentCompleted', (p.waitSeconds || 150) * 1000);
    return resultOf(e);
  } catch (err) {
    try { B.abort(); } catch { /* ignore */ }
    throw err;
  } finally { try { B.endSession(); } catch { /* ignore */ } }
}
async function doVoid(p) {
  const shva = p.device.shvaTerminalId; await connect(p.device);
  check(B.startSession(p.invoice || 'void', 'ILS', null), 'Start session'); await waitEvent((e) => e.Type === 'SESSION_STARTED', 20000);
  try {
    check(B.voidEx(0, 'ILS', terminalData(shva, '400', { originalTransactionUid: p.uid }), JSON.stringify({ reason: 'customer_cancelled' })), 'Void');
    const e = await waitEvent((x) => x.Kind === 'PaymentCompleted', 60000); const r = resultOf(e); r.approved = r.authResult === 'VOIDED' || r.approved; return r;
  } finally { try { B.endSession(); } catch { /* ignore */ } }
}
async function query(p, id, note) {
  const shva = p.device.shvaTerminalId; await connect(p.device);
  check(B.query(id, shva, note || null), 'Query'); const e = await waitEvent((x) => x.Kind === 'TransactionQuery' || x.Kind === 'Reconciliation', 90000);
  return { approved: String(e.Status || '0') === '0', message: e.Message || '' };
}
async function doSetup(p) {   // first time on a terminal: give it its device id in VHQ, then download the Shva parameters
  const a = await query(p, 'SetVhqDeviceId', p.device.deviceId); if (!a.approved) return { ...a, message: 'Set device id: ' + a.message };
  const b = await query(p, 'DownloadAshraitParameters'); return { ...b, message: b.approved ? 'Terminal prepared (device id set, Shva parameters downloaded)' : 'Download of parameters: ' + b.message };
}

// ───────────────────────── PAX / Adytech "TPE" (JSON-RPC over HTTPS, port 8443) ─────────────────────────
// The terminal's own certificate is self-signed and the spec asks for encryption only, so it is not verified — but only for the IP the terminal's properties name.
const https = require('https');
let rpcId = 100;
function rpc(dev, method, details, timeoutMs) {
  const body = JSON.stringify({ id: ++rpcId, method, ...(details ? { details } : {}) });
  return new Promise((resolve, reject) => {
    const req = https.request({ host: dev.ip, port: dev.port || 8443, path: '/JTerminal', method: 'POST', rejectUnauthorized: false, timeout: timeoutMs || 15000,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      let d = ''; res.setEncoding('utf8'); res.on('data', (c) => (d += c));
      res.on('end', () => { try { const j = JSON.parse(d); if (j.error) reject(Object.assign(new Error(`${j.error.message || 'error'} (${j.error.code})`), { rpcError: j.error })); else resolve(j.details || {}); } catch { reject(new Error('Unreadable answer from the terminal')); } });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('No answer from the terminal'), { code: 'NOANSWER' })));
    req.on('error', (e) => reject(Object.assign(e, { sent: true })));
    req.end(body);
  });
}
// The terminal's own receipt lines ("as defined by ABS"): [{name,value}]. A card number is cut to its last 4 digits here, before anything leaves this PC.
const LABEL_KEYS = ['name', 'label', 'title', 'key', 'caption', 'description', 'desc', 'text', 'field', 'header', 'prompt'], VALUE_KEYS = ['value', 'val', 'data', 'content', 'text'];
function oneLine(r) {   // whatever the terminal calls its fields: {name,value}, {label,value}, {key,value}, a single {"label":"value"}, or "label: value"
  if (r == null) return null;
  if (typeof r === 'string') { const i = r.indexOf(':'); return i > 0 ? { name: r.slice(0, i).trim(), value: r.slice(i + 1).trim() } : { name: '', value: r.trim() }; }
  if (typeof r !== 'object') return { name: '', value: String(r) };
  const str = (k) => (typeof r[k] === 'string' || typeof r[k] === 'number' ? String(r[k]) : undefined);
  const vk = VALUE_KEYS.find((k) => str(k) !== undefined), value = vk ? str(vk) : '';
  let name = LABEL_KEYS.filter((k) => k !== vk).map(str).find((v) => v !== undefined && v !== '') ?? '';
  if (!name) { const others = Object.keys(r).filter((k) => k !== vk && (typeof r[k] === 'string' || typeof r[k] === 'number')); if (!vk && others.length === 1) return { name: others[0], value: String(r[others[0]]) }; if (others.length === 1 && vk) name = String(r[others[0]]); }
  return { name, value };
}
let shapeLogged = false;
function nvList(x) {
  const arr = Array.isArray(x) ? x : x && typeof x === 'object' ? Object.entries(x).map(([name, value]) => ({ name, value })) : [];
  if (!shapeLogged && arr.length) { shapeLogged = true; log('receipt line fields from the terminal:', Object.keys(arr[0] && typeof arr[0] === 'object' ? arr[0] : { text: 1 }).join(', ')); }   // key names only, never values
  return arr.slice(0, 60).map(oneLine).filter(Boolean).map((r) => {
    const name = String(r.name ?? '').slice(0, 80); let value = String(r.value ?? '').slice(0, 200);
    if (/card.?n(o|um)|pan|מספר כרטיס/i.test(name) && !/name|שם/i.test(name)) { const d = value.replace(/\D/g, ''); if (d.length > 4) value = d.slice(-4); }
    return { name, value };
  }).filter((r) => r.name || r.value);
}
const ADY_BRANDS = { 0: 'PL', 1: 'Mastercard', 2: 'Visa', 3: 'Diners', 4: 'Amex', 5: 'Isracard', 6: 'JCB', 7: 'Discover', 8: 'Maestro' };
function adyResult(d) {   // the full card number never leaves this function: only the last 4 digits go on
  const digits = String(d.card_number || '').replace(/\D/g, '');
  return { approved: Number(d.result_code) === 0, authResult: Number(d.result_code) === 0 ? 'AUTHORIZED' : 'DECLINED', uid: String(d.trans_TPE_id || ''), authCode: String(d.issuer_auth_num || d.acquirer_auth_num || d.auth_code_acquirer || ''),
    last4: digits.length >= 4 ? digits.slice(-4) : '', brand: ADY_BRANDS[d.brand] || d.card_name || '', message: String(d.result_msg || ''),
    receipts: { merchant: nvList(d.merchant_receipt), customer: nvList(d.customer_receipt) },
    extra: { rrn: String(d.rrn || ''), merchantId: String(d.acquirer_merchantID || ''), fileNo: String(d.file_no || ''), software: String(d.end_software_version || ''), entryMode: d.pos_entry_mode ?? '', cardName: String(d.card_name || '') } };
}
const sleepMs = sleep;
async function adySale(p) {
  const dev = p.device, id = p.localPaymentId;
  try { await rpc(dev, 'Reset_State'); } catch (e) { if (e.sent) throw new Error('Cannot reach the terminal at ' + dev.ip + ': ' + e.message); }
  const det = { trans_POS_id: id, pos_id: dev.posId || undefined, amount: p.amountMinor, currency_code: 376, emv_trans_type: 1, credit_terms: Number(p.creditTerms || 1),
    check_double_trans: p.checkDouble !== false, double_trans_check_period_sec: 120, card_reading_timeout_sec: 60, is_async: false, additional_info: 'inv' + p.invoice };
  if (p.installments > 1) { det.num_payments = p.installments; det.first_payment = p.firstPaymentMinor; }
  try { return adyResult(await rpc(dev, 'Perform_Transaction', det, ((p.waitSeconds || 150) + 20) * 1000)); }
  catch (e) {
    if (e.rpcError) return { approved: false, authResult: 'ERROR', message: e.message };          // the terminal refused the request: nothing was charged
    // The answer got lost (network drop, timeout). The terminal may still have approved: ask it, by our own transaction id, before anyone retries.
    log('answer lost, asking the terminal about', id);
    for (let i = 0; i < 12; i++) {
      await sleepMs(5000);
      try {
        const c = await rpc(dev, 'Is_POS_Trans_Completed', { trans_POS_ids: [id] });
        const t = (c.transactions || [])[0];
        if (t && t.is_completed) return adyResult(await rpc(dev, 'Get_POS_Trans_Details', { trans_POS_id: id }));
        if (i >= 4 && t && !t.is_completed) return { approved: false, authResult: 'NOT_COMPLETED', message: 'The terminal did not complete the payment' };
      } catch { /* terminal still unreachable: keep trying */ }
    }
    throw Object.assign(new Error('UNKNOWN RESULT — the terminal did not answer. Check the terminal before charging again'), { code: 'UNKNOWN' });
  }
}
async function adyVoid(p) { const d = await rpc(p.device, 'Cancel_Transaction', { trans_POS_id: p.transPosId, pos_id: p.device.posId || undefined }, 90000); const r = adyResult(d); return { ...r, authResult: r.approved ? 'VOIDED' : r.authResult }; }
async function adyEod(p) { const d = await rpc(p.device, 'Perform_Periodic_Update', null, 180000); return { approved: Number(d.result_code) === 0, message: String(d.result_msg || '') + (d.num_transactions_transmitted != null ? ` — ${d.num_transactions_transmitted} transactions sent` : '') }; }
async function adyStatus(p) {
  const st = await rpc(p.device, 'Get_Status'); const state = typeof st === 'string' ? st : String(st.tpe_status || JSON.stringify(st));
  let info = ''; try { const t = await rpc(p.device, 'Get_TPE_Params'); info = ` — ${t.merchant_name || ''} terminal ${t.terminal_number || ''}${t.app_version ? ' v' + t.app_version : ''}`; } catch { /* optional */ }
  return { approved: /ready/i.test(state), message: state + info };
}
async function adySetup(p) {   // the terminal must have its Shva terminal number established
  const s = await adyStatus(p);
  if (!/NotEstablished/i.test(s.message)) return { approved: true, message: 'Terminal is already set up — ' + s.message };
  if (!p.device.shvaTerminalId) return { approved: false, message: 'Terminal not established: enter the Shva terminal number in the terminal settings' };
  const d = await rpc(p.device, 'Establish_Terminal', { terminal_number: p.device.shvaTerminalId, is_auto_broadcast: true, auto_broadcast_hour: '03:00' }, 120000);
  return { approved: Number(d.result_code) === 0, message: String(d.result_msg || 'Established') };
}
const ADY_HANDLERS = { sale: adySale, void: adyVoid, eod: adyEod, status: adyStatus, setup: adySetup };
const PSDK_HANDLERS_NOTE = 'status';

const HANDLERS = { sale: doSale, void: doVoid, setup: doSetup, lasttx: (p) => query(p, 'getLastTransaction'), eod: (p) => query(p, 'Deposit'), status: async (p) => { await connect(p.device); return { approved: true, message: 'Connected and logged in to the terminal' }; } };

// ───────────────────────── talking to the server ─────────────────────────
// One agent can serve several terminals (PAX, Verifone, …): config "terminals": [{ "terminalId": 2, "agentKey": "…" }, …] (or the old single terminalId + agentKey).
const TERMS = Array.isArray(cfg.terminals) && cfg.terminals.length ? cfg.terminals : [{ terminalId: cfg.terminalId, agentKey: cfg.agentKey }];
async function api(method, url, body, key) {
  const r = await fetch(cfg.server.replace(/\/$/, '') + url, { method, headers: { 'x-agent-key': key, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(40000) });
  if (r.status === 401) throw new Error('The server refused the agent key (create a new key in Back office → Card terminals)');
  return r.json();
}
let psdkLock = Promise.resolve();   // the Verifone bridge is one connection: Verifone jobs run one at a time, PAX jobs of other terminals are not held up by them
async function serve(t) {
  let busy = false;
  for (;;) {
    try {
      const { job } = await api('GET', `/api/card-agent/poll?terminalId=${t.terminalId}&wait=20`, null, t.agentKey);
      if (job && !busy) {
        busy = true; log('terminal', t.terminalId, 'job', job.id, job.kind);
        let out; let ok = true;
        const ady = job.payload.device && job.payload.device.driver === 'ady';
        const handler = (ady ? ADY_HANDLERS : HANDLERS)[job.kind] || (async () => { throw new Error('Unknown job ' + job.kind); });
        const run = async () => { try { out = await handler(job.payload); } catch (e) { ok = false; out = { approved: false, message: String(e.message || e) }; ready = e.code === 'TIMEOUT' ? false : ready; } };
        if (ady) await run(); else { const turn = psdkLock.then(run); psdkLock = turn.catch(() => {}); await turn; }
        log('terminal', t.terminalId, 'job', job.id, ok ? (out.approved ? 'approved' : 'not approved: ' + [out.authResult, out.message].filter(Boolean).join(' - ')) : 'error: ' + out.message);
        await api('POST', '/api/card-agent/result', { terminalId: t.terminalId, jobId: job.id, ok, result: out }, t.agentKey); busy = false;
      }
    } catch (e) { busy = false; log('terminal', t.terminalId, 'server:', e.message); await sleep(5000); }
  }
}
(async () => {
  log(`iMenu25 card agent started${MOCK ? ' (MOCK terminal)' : ''}; terminals ${TERMS.map((t) => '#' + t.terminalId).join(', ')}`);
  if (!cfg.storageFile) cfg.storageFile = path.join(process.env.ProgramData || __dirname, 'iMenu25Card', 'psdk.store');
  await Promise.all(TERMS.map(serve));
})();
