import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { pool } from '../db/connection';
import { adapters, ingest, type InboundOrder } from './inbound';
import { loadSettings } from './messaging';
import { closeOnPlatformAccount } from './platformBilling';

/**
 * Wolt Order API ("ping + pull"): Wolt calls our webhook with a small signed notification (order id, venue id, status, resource_url);
 * we check the signature (HMAC-SHA256, hex, header WOLT-SIGNATURE, client secret = ours), then GET the order from resource_url with the venue API key.
 * Notifications: PRODUCTION (the iPad accepted it → we take it in), READY, DELIVERED, REJECTED (mirrored here). Accept / reject / ready are done on Wolt's iPad.
 * The API key (from Wolt) is typed by the manager; the client secret is made by the app, shown once, and given to Wolt. Neither leaves the server.
 */
export interface WoltCfg { apiKey: string; clientSecret: string; hookId: string; publicUrl: string; venueId: string }

export async function loadWolt(branchId: number): Promise<(WoltCfg & { enabled: boolean; autoAccept: boolean }) | null> {
  const [[r]]: any = await pool.execute("SELECT enabled, auto_accept AS a, config FROM delivery_sources WHERE branch_id = ? AND code = 'wolt'", [branchId]);
  if (!r) return null;
  let c: any = {}; try { c = JSON.parse(r.config || '{}'); } catch { /* empty */ }
  return { apiKey: String(c.apiKey || ''), clientSecret: String(c.clientSecret || ''), hookId: String(c.hookId || ''), publicUrl: String(c.publicUrl || '').replace(/\/+$/, ''), venueId: String(c.venueId || ''), enabled: !!r.enabled, autoAccept: !!r.a };
}
async function put(branchId: number, next: WoltCfg) {
  await pool.execute("INSERT INTO delivery_sources (branch_id, code, name, enabled, config) VALUES (?, 'wolt', 'Wolt', 1, ?) ON DUPLICATE KEY UPDATE config = VALUES(config)", [branchId, JSON.stringify(next)]);
}
const empty: WoltCfg = { apiKey: '', clientSecret: '', hookId: '', publicUrl: '', venueId: '' };
export async function saveWolt(branchId: number, patch: Partial<WoltCfg>): Promise<void> {
  const cur = (await loadWolt(branchId)) || empty;
  await put(branchId, {
    apiKey: patch.apiKey ? String(patch.apiKey).trim() : cur.apiKey, clientSecret: cur.clientSecret, hookId: cur.hookId || crypto.randomBytes(16).toString('hex'),
    publicUrl: patch.publicUrl !== undefined ? String(patch.publicUrl).trim().replace(/\/+$/, '') : cur.publicUrl, venueId: patch.venueId !== undefined ? String(patch.venueId).trim() : cur.venueId,
  });
}
/** A new client secret (256 bits, random). It is returned once, so the manager can give it to Wolt; the old one stops working. */
export async function newWoltSecret(branchId: number): Promise<string> {
  const cur = (await loadWolt(branchId)) || empty, secret = crypto.randomBytes(32).toString('hex');
  await put(branchId, { ...cur, clientSecret: secret, hookId: cur.hookId || crypto.randomBytes(16).toString('hex') });
  return secret;
}
export async function woltWebhookBase(branchId: number): Promise<string> { return ((await loadWolt(branchId))?.publicUrl || (await loadSettings(branchId)).publicUrl || process.env.PUBLIC_URL || '').replace(/\/+$/, ''); }

const cents = (v: any) => (Number(v?.amount ?? 0) || 0) / 100;
const il = (p: any) => String(p || '').replace(/[^\d+]/g, '').replace(/^\+?972/, '0');

/** Wolt order (GET resource_url) → the app's inbound shape. unit_price already includes the options' prices; the options go on the line for the kitchen. */
export function normalizeWolt(p: any): InboundOrder {
  const d = p.delivery || {}, type = String(d.type || ''), loc = d.location || null;
  const takeaway = type === 'takeaway' || type === 'eatin';
  const pre = p.pre_order || p.preorder || null;
  return {
    externalId: String(p.id), kind: takeaway ? 'takeaway' : 'delivery',
    customer: { name: p.consumer_name || undefined, phone: il(p.consumer_phone_number) },
    address: { street: loc ? [loc.street_address, loc.apartment].filter(Boolean).join(' ') || String(loc.formatted_address || '').replace(/\n/g, ', ') : '', city: loc?.city || '', notes: loc?.formatted_address && loc.street_address ? '' : '' },
    promisedAt: (p.type === 'preorder' && (pre?.preorder_time || pre?.time)) || p.pickup_eta || null,
    prepaid: true, platformCourier: !takeaway && !loc, deliveryFee: d.fee ? cents(d.fee) : 0,
    note: [p.order_number ? `Wolt #${p.order_number}` : '', type === 'eatin' ? 'eat-in' : '', p.company_tax_id ? `tax id ${p.company_tax_id}` : '', p.consumer_comment].filter(Boolean).join(' · ') || undefined,
    items: (Array.isArray(p.items) ? p.items : []).map((it: any) => ({
      externalId: String(it.pos_id || it.id || it.name), name: String(it.name || '?'), quantity: Number(it.count) || 1,
      price: it.unit_price ? cents(it.unit_price) : cents(it.total_price) / (Number(it.count) || 1),
      options: (Array.isArray(it.options) ? it.options : []).map((o: any) => `${(Number(o.count) || 1) > 1 ? o.count + '× ' : ''}${o.value || o.name}`),
    })),
  };
}
adapters.wolt = { normalize: normalizeWolt };   // nothing to tell Wolt: the iPad does accept / reject / ready

/** The resource_url must really be Wolt's (a signed body already proves it, this is a second lock): https and a wolt.com / woltapi.com host. */
export function okWoltUrl(u: string): boolean {
  try {
    const x = new URL(u); const h = x.hostname.toLowerCase();
    if (process.env.WOLT_TEST_HOST && x.host === process.env.WOLT_TEST_HOST) return true;
    return x.protocol === 'https:' && (h.endsWith('.wolt.com') || h.endsWith('.woltapi.com'));
  } catch { return false; }
}

export async function woltGet(url: string, apiKey: string): Promise<{ status: number; json: any }> {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: { 'WOLT-API-KEY': apiKey, Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }, signal: ctl.signal });
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
    return { status: r.status, json };
  } finally { clearTimeout(timer); }
}

export function verifyWolt(raw: Buffer, header: string, secret: string): boolean {
  const exp = Buffer.from(crypto.createHmac('sha256', secret).update(raw).digest('hex'), 'utf8'), got = Buffer.from(String(header || '').trim().toLowerCase(), 'utf8');
  return got.length === exp.length && crypto.timingSafeEqual(got, exp);
}

async function branchByHook(hookId: string): Promise<number | null> {
  if (!/^[a-f0-9]{32}$/.test(hookId)) return null;
  const [rows]: any = await pool.execute("SELECT branch_id AS b, config FROM delivery_sources WHERE code = 'wolt' AND enabled = 1 AND config LIKE ?", [`%${hookId}%`]);
  for (const r of rows) { try { if (JSON.parse(r.config).hookId === hookId) return r.b; } catch { /* skip */ } }
  return null;
}

/** POST /api/webhooks/wolt/:hookId — Wolt's order notifications. */
export const woltWebhook = Router();
woltWebhook.post('/:hookId', async (req: Request, res: Response) => {
  const b = await branchByHook(String(req.params.hookId));
  if (!b) return res.status(404).json({ code: 'UNKNOWN_HOOK' });
  const c = (await loadWolt(b))!, raw: Buffer | undefined = (req as any).rawBody;
  if (!raw || !c.clientSecret || !verifyWolt(raw, String(req.header('wolt-signature') || ''), c.clientSecret)) return res.status(401).json({ code: 'BAD_SIGNATURE' });
  const o = req.body?.order || {}, id = String(o.id || ''), st = String(o.status || '').toUpperCase();
  if (!id) return res.status(400).json({ code: 'BAD_NOTIFICATION' });
  if (c.venueId && o.venue_id && String(o.venue_id) !== c.venueId) return res.status(200).json({ success: true, ignored: 'other venue' });
  try {
    const [[have]]: any = await pool.execute("SELECT order_id AS oid, status FROM order_delivery WHERE branch_id = ? AND source = 'wolt' AND external_id = ?", [b, id]);
    if (st === 'PRODUCTION' || ((st === 'READY' || st === 'DELIVERED') && !have)) {
      if (have) return res.status(200).json({ success: true, duplicate: true });
      if (!c.apiKey) return res.status(500).json({ code: 'NO_API_KEY' });
      if (!okWoltUrl(String(o.resource_url || ''))) return res.status(400).json({ code: 'BAD_RESOURCE_URL' });
      const g = await woltGet(String(o.resource_url), c.apiKey);
      if (g.status !== 200) { console.warn('wolt: GET order failed, HTTP', g.status); return res.status(502).json({ code: 'GET_FAILED', httpStatus: g.status }); }   // a non-2xx makes Wolt retry
      const r = await ingest(b, 'wolt', normalizeWolt(g.json), c.autoAccept, g.json);
      return res.status(200).json({ success: true, orderId: r.orderId, duplicate: r.duplicate });
    }
    if (have && st === 'READY' && ['new', 'accepted'].includes(have.status)) await pool.execute("UPDATE order_delivery SET status = 'ready' WHERE order_id = ?", [have.oid]);
    else if (have && st === 'DELIVERED' && !['delivered', 'cancelled'].includes(have.status)) { await pool.execute("UPDATE order_delivery SET status = 'delivered', delivered_at = NOW() WHERE order_id = ?", [have.oid]); await closeOnPlatformAccount(b, have.oid); }
    else if (have && st === 'REJECTED' && !['delivered', 'cancelled'].includes(have.status)) await pool.execute("UPDATE order_delivery SET status = 'cancelled' WHERE order_id = ?", [have.oid]);
    return res.status(200).json({ success: true });
  } catch (e: any) { console.warn('wolt webhook:', String(e?.message || e).slice(0, 150)); return res.status(e?.code === 'BAD_ORDER' ? 400 : 500).json({ code: e?.code || 'ERROR' }); }
});
