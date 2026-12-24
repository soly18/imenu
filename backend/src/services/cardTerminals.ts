import net from 'net';
import { runAgentJob, agentOnline } from './cardAgent';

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
export interface ChargeReq { amount: number; currency: string; orderId: number; installments: number; cfg: Record<string, any>; terminalRowId?: number; branchId?: number; cardPaymentId?: number }
export interface ChargeRes { approved: boolean; txnId?: string; authCode?: string; last4?: string; brand?: string; installments?: number; message?: string; isTest?: boolean }
export interface Provider {
  key: string; label: string; transport: 'network' | 'device' | 'agent' | 'none'; status: 'ready' | 'needs_integration'; description: string;
  fields: Field[]; charge?: (r: ChargeReq) => Promise<ChargeRes>; test?: (cfg: Record<string, any>, terminalRowId?: number) => Promise<{ ok: boolean; message: string }>;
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
  return { approved: !!r.approved, txnId: r.uid || undefined, authCode: r.authCode || undefined, last4: r.last4 || undefined, brand: r.brand || undefined, installments, message: r.message || r.authResult };
}

export const PROVIDERS: Provider[] = [
  { key: 'manual', label: 'Manual — enter the approval by hand', transport: 'none', status: 'ready',
    description: 'The customer pays on a stand-alone terminal; the cashier types the approval details (last 4 digits, approval number, brand, installments). No card number is ever entered or stored.', fields: [] },
  { key: 'simulator', label: 'Simulator (demo / training)', transport: 'network', status: 'ready',
    description: 'Pretends to be a terminal. Approves after a short wait; an amount ending in .13 is declined. For demos and training only — no money moves.',
    fields: [{ key: 'delayMs', label: 'Wait before answering (ms)', type: 'number', default: 2500 }, { key: 'declineCents13', label: 'Decline amounts ending in .13', type: 'bool', default: true }],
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
      { key: 'agentToken', label: 'Card program key (created with the Create key button)', type: 'password', secret: true }, { key: 'timeout', label: 'Wait for the customer (seconds)', type: 'number', default: 120 }],
    charge: (r) => agentCharge(r, 'verifone_psdk'),
    test: async (_cfg, id) => id && agentOnline(id) ? { ok: true, message: 'The card program on the restaurant PC is online' } : { ok: false, message: 'The card program on the restaurant PC has not contacted the server in the last minute' } },
  { key: 'ady_tpe', label: 'PAX / Adytech terminal (Shva, ADY TPE) via the card program on the PC', transport: 'agent', status: 'ready',
    description: 'A PAX terminal running the Adytech payment application (JTerminal), reached over the restaurant network (HTTPS, port 8443). The card is read on the terminal; the app never sees a card number.',
    fields: [{ key: 'terminalIp', label: 'Terminal IP address', type: 'text' }, { key: 'terminalPort', label: 'Terminal port', type: 'number', default: 8443 },
      { key: 'shvaTerminalId', label: 'Shva terminal number (only for Prepare terminal)', type: 'text' }, { key: 'posId', label: 'POS id (when several tills share the terminal)', type: 'text' },
      { key: 'checkDouble', label: 'Refuse the same card+amount twice within 2 minutes', type: 'bool', default: true },
      { key: 'agentToken', label: 'Card program key (created with the Create key button)', type: 'password', secret: true }, { key: 'timeout', label: 'Wait for the customer (seconds)', type: 'number', default: 120 }],
    charge: (r) => agentCharge(r, 'ady_tpe'),
    test: async (_cfg, id) => id && agentOnline(id) ? { ok: true, message: 'The card program on the restaurant PC is online' } : { ok: false, message: 'The card program on the restaurant PC has not contacted the server in the last minute' } },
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
export const publicProviders = () => PROVIDERS.map(({ charge, test, ...p }) => ({ ...p, canTest: !!test }));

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
