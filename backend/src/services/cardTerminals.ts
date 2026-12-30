import net from 'net';
import { runAgentJob, agentOnline } from './cardAgent';
import { shvaKeyedCharge, shvaTest } from './shvaWeb';

/**
 * Card payment terminals. Every make of terminal is a PROVIDER: a settings form (fields) plus the code that talks to the device.
 * The POS only ever sees this interface, so a new make is one new provider here.
 *   transport 'network' : the server talks to the terminal (TCP/HTTP) or to the acquirer's cloud.
 *   transport 'device'  : the app on the Android terminal itself calls the acquirer's app (PAX A77/A35 …) — runs in the native app.
 *   transport 'none'    : nothing to talk to (the cashier enters the approval by hand).
 * status 'ready' = working code; 'needs_integration' = the settings exist, the protocol is added when the acquirer's documentation / a test unit is there.
 * No provider ever returns or stores a full card number, expiry or CVV — only last4, brand and the approval.
 */
export interface Field { key: string; label: string; type: 'text' | 'number' | 'password' | 'select' | 'bool'; secret?: boolean; options?: string[]; default?: string | number | boolean; help?: string }
export interface ChargeReq { lang?: string; amount: number; currency: string; orderId: number; installments: number; cfg: Record<string, any>; keyed?: KeyedCard; saveToken?: boolean; token?: string; terminalRowId?: number; branchId?: number; cardPaymentId?: number }
/** Card typed by hand (phone / delivery orders). Lives only in memory for the one request: never stored, never logged, never returned. */
export interface KeyedCard { cardNumber: string; expMMYY: string; cvv?: string; holderId?: string; customerName?: string; phone?: string }
export interface ChargeRes { token?: string; approved: boolean; txnId?: string; authCode?: string; last4?: string; brand?: string; installments?: number; message?: string; isTest?: boolean; slip?: any }
export interface Provider {
  key: string; label: string; transport: 'network' | 'device' | 'agent' | 'none'; status: 'ready' | 'needs_integration'; description: string;
  fields: Field[]; keyedCharge?: (r: ChargeReq) => Promise<ChargeRes>; tokenCharge?: (r: ChargeReq) => Promise<ChargeRes>; charge?: (r: ChargeReq) => Promise<ChargeRes>; test?: (cfg: Record<string, any>, terminalRowId?: number) => Promise<{ ok: boolean; message: string }>;
}

async function simCharge({ amount, cfg, installments }: ChargeReq): Promise<ChargeRes> {
  await sleep(Math.min(15000, Number(cfg.delayMs) || 2500));
  const cents = Math.round(amount * 100) % 100;
  if (cfg.declineCents13 !== false && cents === 13) return { approved: false, message: 'Declined (simulated)', isTest: true };
  const n = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  return { approved: true, txnId: `SIM${Date.now().toString(36).toUpperCase()}`, authCode: n, last4: '4242', brand: 'Visa', installments, message: 'Approved (simulated)', isTest: true };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function tcpCheck(host: string, port: number, ms = 3000): Promise<{ ok: boolean; message: string }> {
  return new Promise((res) => {
    if (!host || !(port > 0)) return res({ ok: false, message: 'Missing address or port' });
    const s = net.connect({ host, port }); let done = false;
    const fin = (ok: boolean, message: string) => { if (!done) { done = true; s.destroy(); res({ ok, message }); } };
    s.setTimeout(ms, () => fin(false, `No answer from ${host}:${port}`));
    s.on('connect', () => fin(true, `Connected to ${host}:${port}`));
    s.on('error', (e: any) => fin(false, `${host}:${port} — ${e.code || e.message}`));
  });
}

const NET_COMMON: Field[] = [
  { key: 'host', label: 'Terminal IP address', type: 'text' }, { key: 'port', label: 'Port', type: 'number' },
  { key: 'terminalId', label: 'Terminal ID (מספר מסוף)', type: 'text' }, { key: 'merchantId', label: 'Merchant ID (מספר בית עסק)', type: 'text' },
  { key: 'timeout', label: 'Wait for the customer (seconds)', type: 'number', default: 90 },
];
const netTest = async (cfg: Record<string, any>) => tcpCheck(String(cfg.host || ''), Number(cfg.port));
/** Checks a hand-typed card before anything is sent anywhere. Never returns or logs the digits. */
/** Israeli ID number check digit (9 digits, shorter numbers are padded with zeros) */
export function idOk(raw: string): boolean {
  const id = raw.padStart(9, '0'); if (!/^\d{9}$/.test(id) || /^0+$/.test(id)) return false;
  let sum = 0; for (let i = 0; i < 9; i++) { let d = Number(id[i]) * (i % 2 === 0 ? 1 : 2); if (d > 9) d -= 9; sum += d; }
  return sum % 10 === 0;
}
export function checkKeyed(k: KeyedCard | null | undefined): void {
  const bad = (m: string) => Object.assign(new Error(m), { code: 'BAD_CARD' });
  if (!k) throw bad('No card details');
  const num = String(k.cardNumber || '').replace(/\D/g, ''), exp = String(k.expMMYY || '').replace(/\D/g, ''), cvv = String(k.cvv || '').replace(/\D/g, '');
  if (num.length < 12 || num.length > 19 || !luhnOk(num)) throw bad('The card number is not valid');
  if (!/^(0[1-9]|1[0-2])\d\d$/.test(exp)) throw bad('The expiry date is not valid (MMYY)');
  const now = new Date(), yy = now.getFullYear() % 100, mm = now.getMonth() + 1, ey = Number(exp.slice(2)), em = Number(exp.slice(0, 2));
  if (ey < yy || (ey === yy && em < mm) || ey > yy + 20) throw bad('The card has expired');
  if (cvv.length < 3 || cvv.length > 4) throw bad('The 3-digit security code (CVV) is required');
  const id = String(k.holderId || '').replace(/\D/g, '');
  if (id && (id.length > 9 || !idOk(id))) throw bad('The ID number is not valid (check the digits)');
}

const notYet = (name: string) => async (): Promise<ChargeRes> => { throw Object.assign(new Error(`${name}: the connection to this terminal is not added yet`), { code: 'NOT_INTEGRATED' }); };


/** Charge through the card program on the restaurant PC (the terminal's own protocol is spoken there). */
async function agentCharge({ amount, installments, cfg, orderId, terminalRowId, branchId, cardPaymentId }: ChargeReq, providerKey: string): Promise<ChargeRes> {
  if (!terminalRowId || !branchId) throw new Error('Terminal not identified');
  if (providerKey === 'verifone_psdk' && !cfg.shvaTerminalId) throw new Error('Set the Shva terminal number in the terminal settings');
  if (providerKey === 'ady_tpe' && !cfg.terminalIp) throw new Error('Set the terminal IP address in the terminal settings');
  const total = Math.round(amount * 100);
  const first = installments > 1 ? total - (installments - 1) * Math.floor(total / installments) : 0;   // the first payment carries the remainder
  const r = await runAgentJob({ branchId, terminalId: terminalRowId, cardPaymentId, kind: 'sale', answerMs: Math.max(30, Number(cfg.timeout) || 120) * 1000,
    payload: { device: agentDevice(cfg, providerKey), amountMinor: total, tipMinor: 0, currency: 'ILS', shvaTerminalId: String(cfg.shvaTerminalId || ''), invoice: String(orderId), localPaymentId: `cp${cardPaymentId}`,
      creditTerms: installments > 1 ? '8' : '1', installments: installments > 1 ? installments : 0, firstPaymentMinor: first, operation: '4', checkDouble: cfg.checkDouble !== false } });
  return { approved: !!r.approved, txnId: r.uid || undefined, authCode: r.authCode || undefined, last4: r.last4 || undefined, brand: r.brand || undefined, installments, message: r.message || r.authResult, slip: r.slip };
}

// ── Z-Credit (HTTPS gateway; pinpad or keyed card) ──────────────────────────────────────────────────────────────
const ZC_BASE = () => (process.env.ZCREDIT_BASE_URL || 'https://pci.zcredit.co.il/ZCreditWS/api/Transaction/').replace(/\/?$/, '/');
const ZC_BRANDS: Record<number, string> = { 0: 'PL', 1: 'Mastercard', 2: 'Visa', 3: 'Diners', 4: 'Amex', 5: 'Isracard', 6: 'JCB', 7: 'Discover', 8: 'Maestro' };
export const luhnOk = (n: string) => { let sum = 0, alt = false; for (let i = n.length - 1; i >= 0; i--) { let d = n.charCodeAt(i) - 48; if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; } return n.length >= 12 && n.length <= 19 && sum % 10 === 0; };
async function zcPost(cfg: Record<string, any>, method: string, body: Record<string, any>, ms: number) {
  if (!cfg.terminalNumber || !cfg.password) throw new Error('Set the Z-Credit terminal number and password in the terminal settings');
  let res: Response;
  try {
    res = await fetch(ZC_BASE() + method, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ TerminalNumber: String(cfg.terminalNumber), Password: String(cfg.password), ...body }), signal: AbortSignal.timeout(ms) });
  } catch (e: any) {   // the message never contains the request (it may hold a card number)
    throw Object.assign(new Error(e?.name === 'TimeoutError' ? 'UNKNOWN RESULT — no answer from Z-Credit. Check the terminal / Z-Credit before charging again' : 'Cannot reach Z-Credit'), { code: e?.name === 'TimeoutError' ? 'RESULT_UNKNOWN' : 'GATEWAY_UNREACHABLE' });
  }
  try { return await res.json() as any; } catch { throw new Error('Unreadable answer from Z-Credit (HTTP ' + res.status + ')'); }
}
function zcSplit(total: number, n: number) {   // the doc's formula: TransactionSum = (n-1)*OtherPaymentsSum + FirstPaymentSum
  const cents = Math.round(total * 100), other = Math.floor(cents / n);
  return { other: other / 100, first: (cents - (n - 1) * other) / 100 };
}
function zcResult(j: any, installments: number): ChargeRes {
  const digits = String(j.CardNumber || '').replace(/\D/g, '');
  const ok = !j.HasError && Number(j.ReturnCode) === 0 && !j.IsTelApprovalNeeded;
  return { approved: ok, txnId: j.ReferenceNumber != null ? String(j.ReferenceNumber) : undefined, authCode: j.ApprovalNumber ? String(j.ApprovalNumber).trim() : undefined,
    last4: digits.length >= 4 ? digits.slice(-4) : undefined, brand: ZC_BRANDS[Number(j.CardBrandCode)] || j.CardName || undefined, installments,
    message: j.IsTelApprovalNeeded ? `Phone approval needed: ${j.ReturnMessage || ''}` : (j.ReturnMessage || (ok ? 'Approved' : `Declined (${j.ReturnCode})`)) };
}
async function zcCharge(r: ChargeReq, keyed: boolean, byToken = false): Promise<ChargeRes> {
  const { cfg, amount, installments, cardPaymentId } = r; const n = Math.max(1, installments);
  const base: Record<string, any> = { TransactionSum: Math.round(amount * 100) / 100, NumberOfPayments: String(n), TransactionType: '01', CurrencyType: '1', CreditType: n > 1 ? '8' : '1', J: '0',
    ExtraData: `cp${cardPaymentId ?? ''} order${r.orderId}`, AuthNum: '' };
  if (n > 1) { const sp = zcSplit(amount, n); base.FirstPaymentSum = sp.first; base.OtherPaymentsSum = sp.other; }
  if (byToken) {       // a card the customer agreed to keep: Z-Credit's token stands for the card number, expiry and holder ID
    const tk = String(r.token || ''); if (!/^[0-9A-Za-z-]{20,64}$/.test(tk)) throw Object.assign(new Error('The saved card is not valid any more: ask for the card number'), { code: 'BAD_CARD' });
    Object.assign(base, { CardNumber: tk, IsCustomerPresent: 'false' });
  } else if (keyed) {
    const k = r.keyed; if (!k) throw new Error('No card details');
    const num = String(k.cardNumber || '').replace(/\D/g, ''), exp = String(k.expMMYY || '').replace(/\D/g, '');
    if (!luhnOk(num)) throw Object.assign(new Error('The card number is not valid'), { code: 'BAD_CARD' });
    if (!/^(0[1-9]|1[0-2])\d\d$/.test(exp)) throw Object.assign(new Error('The expiry date is not valid (MMYY)'), { code: 'BAD_CARD' });
    Object.assign(base, { CardNumber: num, ExpDate_MMYY: exp, CVV: String(k.cvv || '').replace(/\D/g, '').slice(0, 4), HolderID: String(k.holderId || '').replace(/\D/g, '').slice(0, 12), IsCustomerPresent: 'false',
      CustomerName: String(k.customerName || '').replace(/[^\p{L}\p{N} ]/gu, '').slice(0, 40), PhoneNumber: String(k.phone || '').replace(/[^\d+-]/g, '').slice(0, 20) });
  } else {
    if (!cfg.pinpadId) throw new Error('Set the pinpad ID in the terminal settings');
    Object.assign(base, { CardNumber: 'PINPAD' + String(cfg.pinpadId).trim(), IsCustomerPresent: 'true' });
  }
  const j = await zcPost(cfg, 'CommitFullTransaction', base, Math.max(30, Number(cfg.timeout) || 120) * 1000);
  const out = zcResult(j, n);
  if (out.approved && j.Token && !byToken) out.token = String(j.Token);    // only kept when the customer agreed (the route decides); never shown
  return out;
}

export const PROVIDERS: Provider[] = [
  { key: 'manual', label: 'Manual — enter the approval by hand', transport: 'none', status: 'ready',
    description: 'The customer pays on a stand-alone terminal; the cashier types the approval details (last 4 digits, approval number, brand, installments). No card number is ever entered or stored.', fields: [] },
  { key: 'simulator', label: 'Simulator (demo / training)', transport: 'network', status: 'ready',
    description: 'Pretends to be a terminal. Approves after a short wait; an amount ending in .13 is declined. For demos and training only — no money moves.',
    fields: [{ key: 'delayMs', label: 'Wait before answering (ms)', type: 'number', default: 2500 }, { key: 'declineCents13', label: 'Decline amounts ending in .13', type: 'bool', default: true }, { key: 'allowKeyed', label: 'Allow typing the card number (training the phone orders and saved cards)', type: 'bool', default: false }],
    keyedCharge: async (r) => { const o = await simCharge(r); return o.approved && r.saveToken ? { ...o, last4: String(r.keyed?.cardNumber || '').replace(/\D/g, '').slice(-4) || o.last4, token: 'SIMTOK' + Math.random().toString(36).slice(2, 12).toUpperCase() } : { ...o, last4: String(r.keyed?.cardNumber || '').replace(/\D/g, '').slice(-4) || o.last4 }; },
    tokenCharge: async (r) => ({ ...(await simCharge(r)), last4: undefined, token: r.token }),
    charge: async ({ amount, cfg, installments }) => {
      await sleep(Math.min(15000, Number(cfg.delayMs) || 2500));
      const cents = Math.round(amount * 100) % 100;
      if (cfg.declineCents13 !== false && cents === 13) return { approved: false, message: 'Declined (simulated)', isTest: true };
      const n = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
      return { approved: true, txnId: `SIM${Date.now().toString(36).toUpperCase()}`, authCode: n, last4: '4242', brand: 'Visa', installments, message: 'Approved (simulated)', isTest: true };
    },
    test: async () => ({ ok: true, message: 'Simulator is ready' }) },
  { key: 'pax_android', label: 'PAX A77 / A35 / A920 (Android, acquirer app)', transport: 'device', status: 'needs_integration',
    description: 'The app on the PAX terminal calls the acquirer app installed on the same device (Pelecard, Tranzila, Cardcom, Max … each has its own app and call format).',
    fields: [{ key: 'acquirer', label: 'Acquirer / app', type: 'select', options: ['Pelecard', 'Tranzila', 'Cardcom', 'Max (Leumi Card)', 'Isracard', 'Other'] }, { key: 'appPackage', label: 'Acquirer app package name', type: 'text' },
      { key: 'terminalId', label: 'Terminal ID (מספר מסוף)', type: 'text' }, { key: 'merchantId', label: 'Merchant ID (מספר בית עסק)', type: 'text' }, { key: 'timeout', label: 'Wait for the customer (seconds)', type: 'number', default: 90 }],
    charge: notYet('PAX Android') },
  { key: 'verifone_psdk', label: 'Verifone VM100 / V-series — Shva (Ashrait) via the card program on the PC', transport: 'agent', status: 'ready',
    description: 'A Verifone terminal on the restaurant network. A small card program on a Windows PC in the restaurant (with Verifone\'s SDK) takes the charge from the server and runs it on the terminal. The card is read on the terminal; the app never sees a card number.',
    fields: [{ key: 'shvaTerminalId', label: 'Shva terminal number (מספר מסוף שבא)', type: 'text' },
      { key: 'connectionType', label: 'Connection to the terminal', type: 'select', options: ['tcpip', 'serial', 'bluetooth'], default: 'tcpip' },
      { key: 'terminalIp', label: 'Terminal IP address', type: 'text', help: 'For tcpip' }, { key: 'terminalPort', label: 'Terminal port', type: 'number', default: 9600 },
      { key: 'deviceId', label: 'Device ID (DID) in VHQ', type: 'text', help: 'Used once, by "Prepare terminal"' },
      { key: 'extraConfig', label: 'Extra SDK settings (KEY=VALUE; KEY=VALUE)', type: 'text', help: 'Only if Verifone asks for more keys, e.g. DEVICE_PROTOCOL_KEY=…' },
      { key: 'agentToken', label: 'Card program key (created with the Create key button)', type: 'password', secret: true }, { key: 'timeout', label: 'Wait for the customer (seconds)', type: 'number', default: 120 }, { key: 'autoSlip', label: 'Print the card slip automatically after approval', type: 'select', options: ['off', 'customer', 'both'], default: 'off' }],
    charge: (r) => agentCharge(r, 'verifone_psdk'),
    test: async (_cfg, id) => id && agentOnline(id) ? { ok: true, message: 'The card program on the restaurant PC is online' } : { ok: false, message: 'The card program on the restaurant PC has not contacted the server in the last minute' } },
  { key: 'ady_tpe', label: 'PAX / Adytech terminal (Shva, ADY TPE) via the card program on the PC', transport: 'agent', status: 'ready',
    description: 'A PAX terminal running the Adytech payment application (JTerminal), reached over the restaurant network (HTTPS, port 8443). The card is read on the terminal; the app never sees a card number.',
    fields: [{ key: 'terminalIp', label: 'Terminal IP address', type: 'text' }, { key: 'terminalPort', label: 'Terminal port', type: 'number', default: 8443 },
      { key: 'shvaTerminalId', label: 'Shva terminal number (only for Prepare terminal)', type: 'text' }, { key: 'posId', label: 'POS id (when several tills share the terminal)', type: 'text' },
      { key: 'checkDouble', label: 'Refuse the same card+amount twice within 2 minutes', type: 'bool', default: true },
      { key: 'agentToken', label: 'Card program key (created with the Create key button)', type: 'password', secret: true }, { key: 'timeout', label: 'Wait for the customer (seconds)', type: 'number', default: 120 }, { key: 'autoSlip', label: 'Print the card slip automatically after approval', type: 'select', options: ['off', 'customer', 'both'], default: 'off' }],
    charge: (r) => agentCharge(r, 'ady_tpe'),
    test: async (_cfg, id) => id && agentOnline(id) ? { ok: true, message: 'The card program on the restaurant PC is online' } : { ok: false, message: 'The card program on the restaurant PC has not contacted the server in the last minute' } },
  { key: 'zcredit', label: 'Z-Credit (pinpad and keyed card, over the internet)', transport: 'network', status: 'ready',
    description: 'Z-Credit gateway. A Z-Credit pinpad takes the card (nothing runs on a PC), or the card is typed in by hand for phone and delivery orders. The server talks to Z-Credit; works from every device. Keyed card details pass through to Z-Credit and are never stored or logged.',
    fields: [{ key: 'terminalNumber', label: 'Z-Credit terminal number', type: 'text' }, { key: 'password', label: 'Z-Credit terminal password', type: 'password', secret: true },
      { key: 'pinpadId', label: 'Pinpad ID (leave empty if you only key cards)', type: 'text' },
      { key: 'allowKeyed', label: 'Allow typing the card number by hand (phone / delivery orders)', type: 'bool', default: false },
      { key: 'timeout', label: 'Wait for the customer (seconds)', type: 'number', default: 120 }, { key: 'autoSlip', label: 'Print the card slip automatically after approval', type: 'select', options: ['off', 'customer', 'both'], default: 'off' }],
    charge: (r) => zcCharge(r, false), keyedCharge: (r) => zcCharge(r, true), tokenCharge: (r) => zcCharge(r, true, true),
    test: async (cfg) => {   // asks about a transaction that does not exist: the answer tells whether the credentials are accepted, without charging anything
      try { const j = await zcPost(cfg, 'GetTransactionStatusByReferenceId', { ReferenceID: '1' }, 15000); const c = Number(j.ReturnCode);
        if (c <= -1 && c >= -20) return { ok: false, message: `Z-Credit refused the credentials: ${j.ReturnMessage || c}` };
        if (c === -96) return { ok: false, message: 'Z-Credit requires a TLS 1.2 connection' };
        return { ok: true, message: 'Z-Credit accepted the terminal number and password' }; }
      catch (e: any) { return { ok: false, message: String(e?.message || e) }; } } },
  { key: 'shva_web', label: 'Shva Web-Ashrait EMV (card typed by phone: phone and delivery orders)', transport: 'network', status: 'ready',
    description: 'Card details taken by phone (card number, expiry, CVV, ID, phone) are sent with the amount to Shva over the internet (Web-Ashrait EMV). Nothing is stored here: only the last 4 digits, brand and approval. The approved transactions are deposited to Shva automatically every night (or with the "Send to Shva" button).',
    fields: [{ key: 'environment', label: 'Environment', type: 'select', options: ['test', 'production'], default: 'test', help: 'Stay on test until Shva confirms the terminal works' },
      { key: 'access', label: 'Access', type: 'select', options: ['fixed_ip', 'certificate'], default: 'fixed_ip', help: 'fixed_ip = the server has a fixed IP registered at Shva; certificate = a client certificate (.pfx) installed on the server' },
      { key: 'merchantNumber', label: 'Merchant number (מספר בית עסק, 10 digits)', type: 'text' }, { key: 'userName', label: 'Web-service user name', type: 'text' },
      { key: 'password', label: 'Web-service password', type: 'password', secret: true },
      { key: 'termNo', label: 'Till number (up to 3 digits)', type: 'text', default: '001' },
      { key: 'clientCertFile', label: 'Certificate file on the server (.pfx) — only for access = certificate', type: 'text' }, { key: 'clientCertPass', label: 'Certificate password', type: 'password', secret: true },
      { key: 'baseUrl', label: 'Special address (leave empty)', type: 'text' },
      { key: 'allowKeyed', label: 'Allow typing the card number by hand (phone / delivery orders)', type: 'bool', default: true },
      { key: 'eci', label: 'Security level (ECI) — leave empty. Only if Shva answers 385 (terminal set as e-commerce)', type: 'text' },
      { key: 'timeout', label: 'Wait for the answer (seconds)', type: 'number', default: 60 }, { key: 'autoSlip', label: 'Print the card slip automatically after approval', type: 'select', options: ['no', 'customer', 'both'], default: 'no' }],
    keyedCharge: shvaKeyedCharge, test: (cfg) => shvaTest(cfg) },
  { key: 'verifone_network', label: 'Verifone (V200c / P400 / VX820 … over the network)', transport: 'network', status: 'needs_integration',
    description: 'A Verifone terminal on the same network: the server sends the amount and waits for the answer.',
    fields: [...NET_COMMON, { key: 'protocol', label: 'Protocol', type: 'select', options: ['Verifone ECR', 'Shva / Ashrait', 'Other'] }],
    charge: notYet('Verifone'), test: netTest },
  { key: 'network_generic', label: 'Other terminal over the network (IP)', transport: 'network', status: 'needs_integration',
    description: 'Any other terminal that accepts an amount over TCP/IP. The exact protocol is added when its documentation is available.',
    fields: [...NET_COMMON, { key: 'protocol', label: 'Protocol / make', type: 'text' }], charge: notYet('Network terminal'), test: netTest },
  { key: 'cloud_gateway', label: 'Cloud gateway (HTTPS API of the acquirer)', transport: 'network', status: 'needs_integration',
    description: 'The server calls the acquirer\'s web API (Tranzila, Cardcom, Pelecard …). Also needed for entering a card by hand safely.',
    fields: [{ key: 'baseUrl', label: 'API address', type: 'text' }, { key: 'merchantId', label: 'Merchant / terminal name', type: 'text' }, { key: 'apiKey', label: 'API key / password', type: 'password', secret: true }],
    charge: notYet('Cloud gateway') },
];
/** The terminal's connection settings, sent to the card program with every job — so they are kept in ONE place: the terminal's properties. */
export const agentDevice = (cfg: Record<string, any>, provider = 'verifone_psdk') => ({ driver: provider === 'ady_tpe' ? 'ady' : 'psdk', posId: String(cfg.posId || ''), connectionType: String(cfg.connectionType || 'tcpip'), ip: String(cfg.terminalIp || ''), port: Number(cfg.terminalPort) || 0,
  extra: String(cfg.extraConfig || '').split(/[;\n]/).map((x) => x.trim()).filter((x) => /^[A-Z0-9_]+=/.test(x)), shvaTerminalId: String(cfg.shvaTerminalId || ''), deviceId: String(cfg.deviceId || '') });
export const providerOf = (key: string) => PROVIDERS.find((p) => p.key === key);
export const publicProviders = () => PROVIDERS.map(({ charge, test, keyedCharge, tokenCharge, ...p }) => ({ ...p, canTest: !!test, canToken: !!tokenCharge }));

export const MASK = '••••••••';
/** Config for the screen: secrets replaced by a mask. */
export function maskConfig(provider: string, cfg: Record<string, any>) {
  const p = providerOf(provider); const out: Record<string, any> = { ...cfg };
  for (const f of p?.fields || []) if (f.secret && out[f.key]) out[f.key] = MASK;
  return out;
}
/** Config to save: only the provider's own fields; a masked/empty secret keeps the stored value. */
export function mergeConfig(provider: string, incoming: Record<string, any>, old: Record<string, any>) {
  const p = providerOf(provider); const out: Record<string, any> = {};
  for (const f of p?.fields || []) {
    let v = incoming?.[f.key];
    if (f.secret && (v === MASK || v === '' || v === undefined)) v = old?.[f.key];
    if (v === undefined || v === '') continue;
    out[f.key] = f.type === 'number' ? Number(v) : f.type === 'bool' ? !!v : String(v).slice(0, 300);
  }
  return out;
}
