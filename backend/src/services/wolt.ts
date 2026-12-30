import { pool } from '../db/connection';
import { adapters, ingest, type InboundOrder } from './inbound';

/**
 * Wolt Merchant API v2 (https://merchant-api.wolt.com/v2/purchases): READ-ONLY, one key per venue, max 10 requests / minute, no webhooks.
 * Accepting / rejecting / "ready" are done on Wolt's own iPad, so the app cannot answer Wolt; it polls the purchases and
 *   - takes an order in when Wolt shows it in "production" (the iPad accepted it and gave the customer the time; it can no longer be rejected) — or "ready" if we missed that moment,
 *   - mirrors what happens later on the iPad: rejected / refunded → cancelled here, delivered → delivered here.
 * The API key is typed by the manager in the app (Back Office → Delivery → Wolt) and never leaves the server.
 */
const BASE = process.env.WOLT_API_BASE || 'https://merchant-api.wolt.com';

export async function loadWolt(branchId: number): Promise<{ apiKey: string; enabled: boolean; autoAccept: boolean } | null> {
  const [[r]]: any = await pool.execute("SELECT enabled, auto_accept AS a, config FROM delivery_sources WHERE branch_id = ? AND code = 'wolt'", [branchId]);
  if (!r) return null;
  let c: any = {}; try { c = JSON.parse(r.config || '{}'); } catch { /* empty */ }
  return { apiKey: String(c.apiKey || ''), enabled: !!r.enabled, autoAccept: !!r.a };
}
export async function saveWolt(branchId: number, apiKey: string): Promise<void> {
  if (!apiKey.trim()) return;
  await pool.execute("INSERT INTO delivery_sources (branch_id, code, name, enabled, config) VALUES (?, 'wolt', 'Wolt', 1, ?) ON DUPLICATE KEY UPDATE config = VALUES(config)", [branchId, JSON.stringify({ apiKey: apiKey.trim() })]);
}

export async function woltFetch(branchId: number, hours = 48): Promise<{ status: number; purchases: any[]; msg?: string }> {
  const c = await loadWolt(branchId);
  if (!c?.apiKey) throw Object.assign(new Error('Wolt API key is not set'), { code: 'NOT_CONFIGURED' });
  const now = Date.now(), qs = new URLSearchParams({ start_time: new Date(now - hours * 3600e3).toISOString(), end_time: new Date(now + 60e3).toISOString() });
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(`${BASE}/v2/purchases?${qs}`, { headers: { Authorization: `Bearer ${c.apiKey}`, Accept: 'application/json' }, signal: ctl.signal });
    const text = await r.text(); let j: any = {}; try { j = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, purchases: Array.isArray(j?.purchases) ? j.purchases : [], msg: r.ok ? undefined : String(j?.message || j?.error || text).slice(0, 120) };
  } finally { clearTimeout(timer); }
}

const cents = (v: any) => (Number(v?.amount ?? v) || 0) / 100;

/** A Wolt purchase → the app's inbound shape. unit_price already includes the options' prices; the options are written on the line for the kitchen. */
export function normalizeWolt(p: any): InboundOrder {
  const d = p.delivery || {}, type = String(d.type || '');
  const takeaway = type === 'takeaway' || type === 'eatin';
  return {
    externalId: String(p.id), kind: takeaway ? 'takeaway' : 'delivery',
    customer: { name: p.consumer_name || undefined, phone: '' }, address: { street: '', city: '', notes: '' },
    promisedAt: p.preorder?.time || p.pickup_eta || null, prepaid: true, platformCourier: !takeaway, deliveryFee: d.fee ? cents(d.fee) : 0,
    note: [p.order_number ? `Wolt #${p.order_number}` : '', type === 'eatin' ? 'eat-in' : '', p.consumer_comment].filter(Boolean).join(' · ') || undefined,
    items: (Array.isArray(p.items) ? p.items : []).map((it: any) => ({
      externalId: String(it.pos_id || it.id || it.name), name: String(it.name || '?'), quantity: Number(it.count) || 1, price: it.unit_price ? cents(it.unit_price) : cents(it.total_price) / (Number(it.count) || 1),
      options: (Array.isArray(it.options) ? it.options : []).map((o: any) => `${(Number(o.count) || 1) > 1 ? o.count + '× ' : ''}${o.value || o.name}`),
    })),
  };
}

// The app cannot answer Wolt (no such API): accept / reject / ready on our side change nothing at Wolt.
adapters.wolt = { normalize: normalizeWolt };

export async function pollWolt(): Promise<void> {
  const [rows]: any = await pool.execute("SELECT branch_id AS b FROM delivery_sources WHERE code = 'wolt' AND enabled = 1");
  for (const { b } of rows) {
    try {
      const c = await loadWolt(b); if (!c?.apiKey) continue;
      const r = await woltFetch(b);
      if (r.status !== 200) { console.warn('wolt poll: HTTP', r.status, r.msg || ''); continue; }
      for (const p of r.purchases) {
        const id = String(p.id), st = String(p.order_status || '');
        const [[have]]: any = await pool.execute("SELECT order_id AS oid, status FROM order_delivery WHERE branch_id = ? AND source = 'wolt' AND external_id = ?", [b, id]);
        if (!have) { if (st === 'production' || st === 'ready') await ingest(b, 'wolt', normalizeWolt(p), c.autoAccept, p); continue; }
        if ((st === 'rejected' || st === 'refunded') && have.status !== 'cancelled' && have.status !== 'delivered') await pool.execute("UPDATE order_delivery SET status = 'cancelled' WHERE order_id = ?", [have.oid]);
        else if (st === 'delivered' && !['delivered', 'cancelled'].includes(have.status)) await pool.execute("UPDATE order_delivery SET status = 'delivered', delivered_at = NOW() WHERE order_id = ?", [have.oid]);
      }
    } catch (e: any) { console.warn('wolt poll:', String(e?.message || e).slice(0, 120)); }
  }
}
let timer: NodeJS.Timeout | null = null;
export function startWoltPoller() { if (timer) return; timer = setInterval(() => { pollWolt().catch(() => {}); }, 60000); }
