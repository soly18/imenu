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
const B = loadBridge();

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
const HANDLERS = { sale: doSale, void: doVoid, setup: doSetup, lasttx: (p) => query(p, 'getLastTransaction'), eod: (p) => query(p, 'Deposit') };

// ───────────────────────── talking to the server ─────────────────────────
const H = { 'x-agent-key': cfg.agentKey, 'content-type': 'application/json' };
async function api(method, url, body) {
  const r = await fetch(cfg.server.replace(/\/$/, '') + url, { method, headers: H, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(40000) });
  if (r.status === 401) throw new Error('The server refused the agent key (create a new key in Back office → Card terminals)');
  return r.json();
}
(async () => {
  log(`iMenu25 card agent started${MOCK ? ' (MOCK terminal)' : ''}; terminal #${cfg.terminalId}`);
  if (!cfg.storageFile) cfg.storageFile = path.join(process.env.ProgramData || __dirname, 'iMenu25Card', 'psdk.store');
  let busy = false;
  for (;;) {
    try {
      const { job } = await api('GET', `/api/card-agent/poll?terminalId=${cfg.terminalId}&wait=20`);
      if (job && !busy) {
        busy = true; log('job', job.id, job.kind);
        let out; let ok = true;
        try { out = await (HANDLERS[job.kind] || (async () => { throw new Error('Unknown job ' + job.kind); }))(job.payload); }
        catch (e) { ok = false; out = { approved: false, message: String(e.message || e) }; ready = e.code === 'TIMEOUT' ? false : ready; }
        log('job', job.id, ok ? (out.approved ? 'approved' : 'not approved: ' + (out.authResult || out.message)) : 'error: ' + out.message);
        await api('POST', '/api/card-agent/result', { terminalId: cfg.terminalId, jobId: job.id, ok, result: out }); busy = false;
      }
    } catch (e) { log('server:', e.message); await sleep(5000); }
  }
})();
