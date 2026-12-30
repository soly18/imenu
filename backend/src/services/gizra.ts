import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { pool } from '../db/connection';
import { adapters, ingest, type InboundOrder } from './inbound';
import { loadSettings } from './messaging';

/**
 * Gizra (marketplace for the Shomron area) — "Third-Party POS API".
 * Gizra → us: signed webhooks (order.created / updated / cancelled) at /api/webhooks/gizra/<hookId>.
 * Us → Gizra: REST with a Bearer token (accept / reject / ready, restaurant pause). Polling GET /orders?status=pending is the backup for a missed webhook.
 * The token and the signing secret are typed by the manager in the app (Back Office → Delivery → Sources) and never leave the server.
 */
export interface GizraCfg { baseUrl: string; apiToken: string; signingSecret: string; hookId: string; publicUrl: string }

const SENTINEL = 'gizra';
export async function loadGizra(branchId: number): Promise<(GizraCfg & { enabled: boolean; autoAccept: boolean }) | null> {
  const [[r]]: any = await pool.execute('SELECT enabled, auto_accept AS a, config FROM delivery_sources WHERE branch_id = ? AND code = ?', [branchId, SENTINEL]);
  if (!r) return null;
  let c: any = {}; try { c = JSON.parse(r.config || '{}'); } catch { /* empty */ }
  return { baseUrl: String(c.baseUrl || '').replace(/\/+$/, ''), apiToken: String(c.apiToken || ''), signingSecret: String(c.signingSecret || ''), hookId: String(c.hookId || ''), publicUrl: String(c.publicUrl || '').replace(/\/+$/, ''), enabled: !!r.enabled, autoAccept: !!r.a };
}
export async function saveGizra(branchId: number, patch: Partial<GizraCfg>): Promise<void> {
  const cur = (await loadGizra(branchId)) || { baseUrl: '', apiToken: '', signingSecret: '', hookId: '', publicUrl: '' };
  const next: GizraCfg = {
    baseUrl: patch.baseUrl !== undefined ? String(patch.baseUrl).trim().replace(/\/+$/, '') : cur.baseUrl,
    apiToken: patch.apiToken ? String(patch.apiToken).trim() : cur.apiToken,
    signingSecret: patch.signingSecret ? String(patch.signingSecret).trim() : cur.signingSecret,
    publicUrl: patch.publicUrl !== undefined ? String(patch.publicUrl).trim().replace(/\/+$/, '') : cur.publicUrl,
    hookId: cur.hookId || crypto.randomBytes(16).toString('hex'),
  };
  await pool.execute("INSERT INTO delivery_sources (branch_id, code, name, enabled, config) VALUES (?, 'gizra', 'Gizra', 1, ?) ON DUPLICATE KEY UPDATE config = VALUES(config)", [branchId, JSON.stringify(next)]);
}

const okBase = (u: string) => /^https:\/\/[^\s/]+/i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(u);

/** One call to Gizra with the branch's token; returns the parsed JSON and the HTTP status (never throws on an HTTP error). */
export async function gizraCall(branchId: number, method: 'GET' | 'POST' | 'DELETE', path: string, body?: any): Promise<{ status: number; json: any }> {
  const c = await loadGizra(branchId);
  if (!c || !c.apiToken || !okBase(c.baseUrl)) throw Object.assign(new Error('Gizra is not set up (address / token)'), { code: 'NOT_CONFIGURED' });
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(`${c.baseUrl}/api/v1/pos${path}`, { method, headers: { Authorization: `Bearer ${c.apiToken}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
    return { status: r.status, json };
  } finally { clearTimeout(timer); }
}

const arr = (v: any): any[] => { if (Array.isArray(v)) return v; if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; } } return []; };

/** Gizra order (webhook `order`, or GET /orders/{id} `data`) → the app's inbound shape. Add-ons become their own priced lines, so the totals add up and each has its own POS code. */
export function normalizeGizra(raw: any): InboundOrder {
  const o = raw?.order || raw?.data || raw || {};
  const da = o.delivery_address || {};
  const takeaway = /take|pick|self/i.test(String(o.order_type || '')) && !/deliver/i.test(String(o.order_type || ''));
  const items: InboundOrder['items'] = [];
  for (const it of arr(o.items)) {
    const vl = arr(it.variation_lines), al = arr(it.addon_lines);
    const varPrice = vl.reduce((s: number, v: any) => s + (Number(v.price) || 0), 0);
    items.push({
      externalId: String(it.external_pos_id || it.food_id || it.id || it.food_name), name: String(it.food_name || it.name || '?'), quantity: Number(it.quantity) || 1, price: (Number(it.price) || 0) + varPrice,
      options: vl.map((v: any) => [v.group, v.name].filter(Boolean).join(': ')).filter(Boolean),
    });
    for (const a of al) items.push({ externalId: String(a.external_pos_id || `addon-${a.id || a.name}`), name: `+ ${a.name || 'Add-on'}`, quantity: (Number(a.quantity) || 1) * (Number(it.quantity) || 1), price: Number(a.price) || 0, options: a.pizza_placement && a.pizza_placement !== 'whole' ? [String(a.pizza_placement)] : [] });
  }
  const il = (p: any) => String(p || '').replace(/[^\d+]/g, '').replace(/^\+?972/, '0');
  const paid = String(o.payment_status || '') === 'paid' || (o.payment_method && o.payment_method !== 'cash_on_delivery');
  return {
    externalId: String(o.id ?? ''), kind: takeaway ? 'takeaway' : 'delivery',
    customer: { name: o.customer_name || da.contact_person_name, phone: il(o.customer_phone || da.contact_person_number) },
    address: { street: da.address || '', city: '', notes: [da.floor ? `floor ${da.floor}` : '', o.delivery_instruction].filter(Boolean).join(' · ') },
    promisedAt: o.scheduled && o.schedule_at ? o.schedule_at : null, prepaid: !!paid, platformCourier: !takeaway, deliveryFee: Number(o.delivery_charge) || 0,
    note: [o.order_note, o.restaurant_order_ref ? `#${o.restaurant_order_ref}` : ''].filter(Boolean).join(' · ') || undefined, items,
  };
}

/** Tell Gizra what the restaurant did. A 409 ("already accepted / canceled") is not a failure. */
adapters.gizra = {
  normalize: normalizeGizra,
  notify: async (branchId, ev, d) => {
    const path = ev === 'accepted' ? 'accept' : ev === 'rejected' ? 'reject' : ev === 'ready' ? 'ready' : '';
    if (!path) return;   // "out" / "delivered": Gizra's own drivers handle that
    const r = await gizraCall(branchId, 'POST', `/orders/${encodeURIComponent(d.externalId)}/${path}`, path === 'reject' ? { reason: d.reason || 'Rejected by the restaurant' } : {});
    if (r.status >= 400 && r.status !== 409) throw new Error(`Gizra ${path}: HTTP ${r.status} ${String(r.json?.msg || r.json?.message || '').slice(0, 80)}`);
  },
};

export function verifySignature(raw: Buffer, header: string, secret: string): boolean {
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'), 'utf8'), got = Buffer.from(String(header || ''), 'utf8');
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

async function branchByHook(hookId: string): Promise<number | null> {
  if (!/^[a-f0-9]{32}$/.test(hookId)) return null;
  const [rows]: any = await pool.execute("SELECT branch_id AS b, config FROM delivery_sources WHERE code = 'gizra' AND enabled = 1 AND config LIKE ?", [`%${hookId}%`]);
  for (const r of rows) { try { if (JSON.parse(r.config).hookId === hookId) return r.b; } catch { /* skip */ } }
  return null;
}

/** POST /api/webhooks/gizra/:hookId — the webhook Gizra calls. Authenticated by the HMAC signature over the raw body. */
export const gizraWebhook = Router();
gizraWebhook.post('/:hookId', async (req: Request, res: Response) => {
  const b = await branchByHook(String(req.params.hookId));
  if (!b) return res.status(404).json({ code: 'UNKNOWN_HOOK' });
  const c = (await loadGizra(b))!, raw: Buffer | undefined = (req as any).rawBody;
  if (!raw || !c.signingSecret || !verifySignature(raw, String(req.header('x-gizra-signature') || ''), c.signingSecret)) return res.status(401).json({ code: 'BAD_SIGNATURE' });
  const ts = Number(req.header('x-gizra-timestamp')); if (ts && Math.abs(Date.now() / 1000 - ts) > 600) return res.status(401).json({ code: 'STALE' });
  const ev = String(req.body?.event || '');
  try {
    if (ev === 'order.created') {
      const r = await ingest(b, 'gizra', normalizeGizra(req.body), c.autoAccept, req.body);
      return res.status(200).json({ success: true, orderId: r.orderId, duplicate: r.duplicate });
    }
    if (ev === 'order.cancelled') {
      const ext = String(req.body?.order?.id ?? '');
      await pool.execute("UPDATE order_delivery SET status = 'cancelled' WHERE branch_id = ? AND source = 'gizra' AND external_id = ? AND status NOT IN ('delivered','cancelled')", [b, ext]);
    }
    return res.status(200).json({ success: true });   // order.updated and the rest: nothing to do, answered fast
  } catch (e: any) { console.warn('gizra webhook:', String(e?.message || e).slice(0, 150)); return res.status(e?.code === 'BAD_ORDER' ? 400 : 500).json({ code: e?.code || 'ERROR' }); }
});

/** The backup for a missed webhook: every minute, pending orders at Gizra that we do not have yet are fetched and taken in. */
export async function pollGizra(): Promise<void> {
  const [rows]: any = await pool.execute("SELECT branch_id AS b FROM delivery_sources WHERE code = 'gizra' AND enabled = 1");
  for (const { b } of rows) {
    try {
      const c = await loadGizra(b); if (!c?.apiToken || !okBase(c.baseUrl)) continue;
      const l = await gizraCall(b, 'GET', '/orders?status=pending&limit=50');
      for (const o of (l.json?.data || []) as any[]) {
        const id = String(o.id); const [[have]]: any = await pool.execute("SELECT order_id FROM order_delivery WHERE branch_id = ? AND source = 'gizra' AND external_id = ?", [b, id]);
        if (have) continue;
        const d = await gizraCall(b, 'GET', `/orders/${encodeURIComponent(id)}`);
        if (d.status === 200) await ingest(b, 'gizra', normalizeGizra(d.json), c.autoAccept, d.json);
      }
    } catch (e: any) { console.warn('gizra poll:', String(e?.message || e).slice(0, 120)); }
  }
}
let timer: NodeJS.Timeout | null = null;
export function startGizraPoller() { if (timer) return; timer = setInterval(() => { pollGizra().catch(() => {}); }, 60000); }

export async function webhookBase(branchId: number): Promise<string> { const s = await loadSettings(branchId); return (s.publicUrl || process.env.PUBLIC_URL || '').replace(/\/+$/, ''); }
