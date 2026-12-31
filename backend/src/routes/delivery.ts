import { applyCredits } from './comp';
import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { recalcOrderTotals } from './orders';
import { vatRateAt } from '../services/vat';
import { closeOnPlatformAccount } from '../services/platformBilling';
import { loadWolt, saveWolt, newWoltSecret, woltWebhookBase } from '../services/wolt';
import { loadGizra, saveGizra, gizraCall, webhookBase } from '../services/gizra';
import { PROVIDERS, newSourceKey, hashSourceKey, ingest, acceptOrder, tell, type InboundOrder } from '../services/inbound';

const router = Router();
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const digits = (v: any) => String(v ?? '').replace(/\D/g, '');
const KINDS = ['delivery', 'takeaway'], PAY_MODES = ['prepaid', 'card_now', 'at_door'], STATUSES = ['new', 'accepted', 'ready', 'out', 'delivered', 'cancelled'];
const FEE_NAME = 'Delivery';

// ── zones ──
router.get('/zones', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute('SELECT id, name, fee, min_order AS minOrder, eta_minutes AS etaMinutes, is_active AS isActive, sort_order AS sortOrder FROM delivery_zones WHERE branch_id = ? ORDER BY sort_order, id', [req.user!.branchId]);
  res.json(rows.map((r: any) => ({ ...r, fee: Number(r.fee), minOrder: Number(r.minOrder), isActive: !!r.isActive })));
});
router.put('/zones/:id(\\d+|new)', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}, name = String(b.name || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ code: 'BAD_REQUEST' });
  const vals = [name, Math.max(0, round2(Number(b.fee) || 0)), Math.max(0, round2(Number(b.minOrder) || 0)), Math.max(0, Math.min(600, Math.round(Number(b.etaMinutes) || 45))), b.isActive === false ? 0 : 1, Math.round(Number(b.sortOrder) || 0)];
  if (req.params.id === 'new') { const [r]: any = await pool.execute('INSERT INTO delivery_zones (branch_id, name, fee, min_order, eta_minutes, is_active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)', [req.user!.branchId, ...vals]); return res.status(201).json({ id: r.insertId }); }
  await pool.execute('UPDATE delivery_zones SET name = ?, fee = ?, min_order = ?, eta_minutes = ?, is_active = ?, sort_order = ? WHERE id = ? AND branch_id = ?', [...vals, Number(req.params.id), req.user!.branchId]);
  res.json({ success: true });
});
router.delete('/zones/:id(\\d+)', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE delivery_zones SET is_active = 0 WHERE id = ? AND branch_id = ?', [Number(req.params.id), req.user!.branchId]);   // kept for the history of old orders
  res.json({ success: true });
});

// ── couriers ──
router.get('/couriers', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute('SELECT id, name, phone, is_active AS isActive FROM couriers WHERE branch_id = ? ORDER BY name', [req.user!.branchId]);
  res.json(rows.map((r: any) => ({ ...r, isActive: !!r.isActive })));
});
router.put('/couriers/:id(\\d+|new)', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}, name = String(b.name || '').trim().slice(0, 80), phone = digits(b.phone).slice(0, 20) || null;
  if (!name) return res.status(400).json({ code: 'BAD_REQUEST' });
  if (req.params.id === 'new') { const [r]: any = await pool.execute('INSERT INTO couriers (branch_id, name, phone, is_active) VALUES (?, ?, ?, ?)', [req.user!.branchId, name, phone, b.isActive === false ? 0 : 1]); return res.status(201).json({ id: r.insertId }); }
  await pool.execute('UPDATE couriers SET name = ?, phone = ?, is_active = ? WHERE id = ? AND branch_id = ?', [name, phone, b.isActive === false ? 0 : 1, Number(req.params.id), req.user!.branchId]);
  res.json({ success: true });
});

// ── the caller's phone book: the last address(es) used by this phone number ──
router.get('/lookup', authenticate, async (req: AuthRequest, res: Response) => {
  const ph = digits(req.query.phone);
  if (ph.length < 5) return res.json({ contact: null, addresses: [] });
  const [rows]: any = await pool.execute(
    `SELECT contact_name AS name, phone, address, city, floor_notes AS floorNotes, zone_id AS zoneId, MAX(created_at) AS last, COUNT(*) AS orders
       FROM order_delivery WHERE branch_id = ? AND phone LIKE ? AND kind = 'delivery' AND address IS NOT NULL AND address <> '' GROUP BY contact_name, phone, address, city, floor_notes, zone_id ORDER BY last DESC LIMIT 5`, [req.user!.branchId, `%${ph}`]);
  const [[nm]]: any = await pool.execute("SELECT contact_name AS name FROM order_delivery WHERE branch_id = ? AND phone LIKE ? AND contact_name IS NOT NULL AND contact_name <> '' ORDER BY created_at DESC LIMIT 1", [req.user!.branchId, `%${ph}`]);
  res.json({ contact: nm?.name ? { name: nm.name } : null, addresses: rows.map((r: any) => ({ ...r, orders: Number(r.orders) })) });
});

// ── a customer's last orders (by phone): offered as "same as last time" ──
router.get('/history', authenticate, async (req: AuthRequest, res: Response) => {
  const ph = digits(req.query.phone), branchId = req.user!.branchId;
  if (ph.length < 7) return res.json([]);
  const [ords]: any = await pool.execute(
    `SELECT o.id, o.opened_at AS at, o.total, d.kind FROM order_delivery d JOIN orders o ON o.id = d.order_id
      WHERE d.branch_id = ? AND d.phone LIKE ? AND d.status <> 'cancelled' AND o.status IN ('paid', 'open', 'sent') ORDER BY o.id DESC LIMIT 20`, [branchId, `%${ph.slice(-9)}`]);
  const out: any[] = [];
  for (const o of ords) {
    const [lines]: any = await pool.execute(
      `SELECT oi.id, oi.menu_item_id AS menuItemId, oi.name_primary AS name, oi.quantity, oi.notes FROM order_items oi
        WHERE oi.order_id = ? AND oi.is_voided = 0 AND oi.menu_item_id IS NOT NULL AND oi.tare_of IS NULL AND oi.quantity > 0 ORDER BY oi.id`, [o.id]);
    for (const l of lines) {
      const [ch]: any = await pool.execute('SELECT choice_id FROM order_item_choices WHERE order_item_id = ? AND choice_id IS NOT NULL', [l.id]);
      l.choiceIds = ch.map((c: any) => c.choice_id); l.quantity = Number(l.quantity);
    }
    if (lines.length) out.push({ orderId: o.id, at: o.at, total: Number(o.total), kind: o.kind, lines });
  }
  res.json(out);
});

// ── the delivery data of an order (create or change) ──
router.put('/orders/:id(\\d+)', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}, branchId = req.user!.branchId, id = Number(req.params.id);
  const [[o]]: any = await pool.execute("SELECT id, status FROM orders WHERE id = ? AND branch_id = ?", [id, branchId]);
  if (!o || !['open', 'sent'].includes(o.status)) return res.status(409).json({ code: 'ORDER_CLOSED' });
  const kind = KINDS.includes(b.kind) ? b.kind : 'delivery', payMode = PAY_MODES.includes(b.payMode) ? b.payMode : 'at_door';
  const phone = digits(b.phone).slice(0, 20) || null, name = String(b.contactName || '').trim().slice(0, 100) || null;
  const address = String(b.address || '').trim().slice(0, 200) || null, city = String(b.city || '').trim().slice(0, 80) || null, floor = String(b.floorNotes || '').trim().slice(0, 200) || null;
  if (kind === 'delivery' && !address) return res.status(400).json({ code: 'ADDRESS_REQUIRED' });
  if (!phone && !name) return res.status(400).json({ code: 'CONTACT_REQUIRED' });
  let zoneId: number | null = null, fee = 0;
  if (kind === 'delivery') {
    if (Number(b.zoneId) > 0) { const [[z]]: any = await pool.execute('SELECT id, fee FROM delivery_zones WHERE id = ? AND branch_id = ?', [Number(b.zoneId), branchId]); if (z) { zoneId = z.id; fee = Number(z.fee); } }
    if (b.fee !== undefined && b.fee !== null && b.fee !== '' && Number.isFinite(Number(b.fee))) fee = Math.max(0, round2(Number(b.fee)));   // the cashier may change the fee of this order
  }
  const promised = b.promisedAt ? new Date(b.promisedAt) : null;
  const promisedAt = promised && !isNaN(promised.getTime()) ? promised : null;
  const courierId = Number(b.courierId) > 0 ? Number(b.courierId) : null;
  const [[cur]]: any = await pool.execute('SELECT fee_item_id AS feeItemId FROM order_delivery WHERE order_id = ?', [id]);
  await pool.execute(
    `INSERT INTO order_delivery (order_id, branch_id, kind, source, contact_name, phone, address, city, floor_notes, zone_id, fee, promised_at, courier_id, pay_mode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE kind = VALUES(kind), contact_name = VALUES(contact_name), phone = VALUES(phone), address = VALUES(address), city = VALUES(city), floor_notes = VALUES(floor_notes),
       zone_id = VALUES(zone_id), fee = VALUES(fee), promised_at = VALUES(promised_at), courier_id = VALUES(courier_id), pay_mode = VALUES(pay_mode)`,
    [id, branchId, kind, String(b.source || 'phone').slice(0, 30), name, phone, address, city, floor, zoneId, fee, promisedAt, courierId, payMode]);
  await pool.execute("UPDATE orders SET order_type = ? WHERE id = ?", [kind, id]);
  // the delivery fee is a line of the order (it is part of what the customer pays and of the invoice)
  let feeItemId: number | null = cur?.feeItemId ?? null;
  if (feeItemId) { const [[ex]]: any = await pool.execute('SELECT id FROM order_items WHERE id = ? AND order_id = ? AND menu_item_id IS NULL', [feeItemId, id]); if (!ex) feeItemId = null; }
  if (fee > 0) {
    const vr = { v: await vatRateAt(branchId) };
    if (feeItemId) await pool.execute('UPDATE order_items SET unit_price = ?, total_price = ? WHERE id = ?', [fee, fee, feeItemId]);
    else { const [r]: any = await pool.execute(`INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, vat_rate, sent_to_kitchen) VALUES (?, NULL, ?, 1, ?, ?, ?, 1)`, [id, FEE_NAME, fee, fee, Number(vr?.v) || 0]); feeItemId = r.insertId; }
  } else if (feeItemId) { await pool.execute('DELETE FROM order_items WHERE id = ?', [feeItemId]); feeItemId = null; }
  await pool.execute('UPDATE order_delivery SET fee_item_id = ? WHERE order_id = ?', [feeItemId, id]);
  await recalcOrderTotals(id);
  let gifts: any[] = []; try { if (phone) gifts = await applyCredits(branchId, id, phone); } catch (e: any) { console.error('gifts apply', e?.message || e); }
  res.json({ success: true, fee, gifts });
});

const SEL = `SELECT d.order_id AS orderId, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNo, d.kind, d.source, d.external_id AS externalId, d.contact_name AS contactName, d.phone, d.address, d.city, d.floor_notes AS floorNotes,
  d.zone_id AS zoneId, z.name AS zoneName, d.fee, d.promised_at AS promisedAt, d.courier_id AS courierId, c.name AS courierName, d.courier_kind AS courierKind, d.pay_mode AS payMode, d.status, d.created_at AS createdAt,
  o.total, o.status AS orderStatus, o.opened_at AS openedAt,
  (SELECT MAX(p.processed_at) FROM payments p WHERE p.order_id = o.id) AS paidAt,
  (SELECT COALESCE(SUM(p.amount + p.tip), 0) FROM payments p WHERE p.order_id = o.id) AS paid,
  (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id AND oi.is_voided = 0 AND oi.menu_item_id IS NULL AND oi.name_primary LIKE '⚠%') AS unmapped
  FROM order_delivery d JOIN orders o ON o.id = d.order_id LEFT JOIN delivery_zones z ON z.id = d.zone_id LEFT JOIN couriers c ON c.id = d.courier_id`;
const dto = (r: any) => ({ ...r, fee: Number(r.fee), total: Number(r.total), paid: Number(r.paid), unmapped: Number(r.unmapped) });

// the board: everything not finished + what was finished today
router.get('/board', authenticate, async (req: AuthRequest, res: Response) => {
  const days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 0;   // 0 = what is open + the last 18 hours
  const hours = days ? days * 24 : 18;
  const [rows]: any = await pool.execute(`${SEL} WHERE d.branch_id = ? AND (d.status NOT IN ('delivered','cancelled') OR d.created_at > NOW() - INTERVAL ${hours} HOUR) ORDER BY d.created_at DESC, d.order_id DESC LIMIT 1500`, [req.user!.branchId]);
  const ids = rows.map((r: any) => r.orderId);
  const by = new Map<number, { q: number; n: string }[]>();
  if (ids.length) {
    const [its]: any = await pool.execute(`SELECT order_id, quantity, name_primary FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')}) AND is_voided = 0 AND menu_item_id IS NOT NULL AND tare_of IS NULL ORDER BY id`, ids);
    for (const i of its) { const a = by.get(i.order_id) ?? []; a.push({ q: Number(i.quantity), n: i.name_primary }); by.set(i.order_id, a); }
  }
  res.json(rows.map((r: any) => ({ ...dto(r), items: by.get(r.orderId) ?? [] })));
});
router.get('/orders/:id(\\d+)', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(`${SEL} WHERE d.branch_id = ? AND d.order_id = ?`, [req.user!.branchId, Number(req.params.id)]);
  res.json(rows.length ? dto(rows[0]) : null);
});

// status: new → accepted → ready → out → delivered (or cancelled). The courier may be set at the same time.
router.post('/orders/:id(\\d+)/status', authenticate, async (req: AuthRequest, res: Response) => {
  const st = String(req.body?.status || ''), id = Number(req.params.id), branchId = req.user!.branchId;
  if (!STATUSES.includes(st)) return res.status(400).json({ code: 'BAD_STATUS' });
  const [[d]]: any = await pool.execute('SELECT order_id FROM order_delivery WHERE order_id = ? AND branch_id = ?', [id, branchId]);
  if (!d) return res.status(404).json({ code: 'NOT_FOUND' });
  if (Number(req.body?.courierId) > 0) { const [[c]]: any = await pool.execute('SELECT id FROM couriers WHERE id = ? AND branch_id = ? AND is_active = 1', [Number(req.body.courierId), branchId]); if (!c) return res.status(400).json({ code: 'BAD_COURIER' }); await pool.execute('UPDATE order_delivery SET courier_id = ? WHERE order_id = ?', [c.id, id]); }
  if (st === 'accepted') { await acceptOrder(branchId, id, req.user!.employeeId); return res.json({ success: true }); }   // kitchen tickets + tell the provider
  if (st === 'cancelled') await tell(branchId, id, 'rejected', String(req.body?.reason || '').slice(0, 100) || undefined);
  if (['ready', 'out', 'delivered'].includes(st)) await tell(branchId, id, st as any);
  await pool.execute(`UPDATE order_delivery SET status = ?, out_at = IF(? = 'out', NOW(), out_at), delivered_at = IF(? = 'delivered', NOW(), delivered_at) WHERE order_id = ?`, [st, st, st, id]);
  if (st === 'delivered') void closeOnPlatformAccount(branchId, id);   // a delivery company's order goes on the company's account (delivery note)
  res.json({ success: true });
});


// ── sources: the providers that send orders in ──
router.get('/sources', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute('SELECT code, name, enabled, auto_accept AS autoAccept, key_tail AS keyTail FROM delivery_sources WHERE branch_id = ?', [req.user!.branchId]);
  const have = new Map<string, any>(rows.map((r: any) => [r.code, r]));
  const g = await loadGizra(req.user!.branchId), wolt = await loadWolt(req.user!.branchId);
  const woltBase = wolt ? await woltWebhookBase(req.user!.branchId) : '';
  const gizra = g ? { baseUrl: g.baseUrl, tokenSet: !!g.apiToken, tokenTail: g.apiToken.slice(-4), secretSet: !!g.signingSecret, webhookPath: g.hookId ? `/api/webhooks/gizra/${g.hookId}` : '', publicUrl: g.publicUrl, webhookBase: g.publicUrl || await webhookBase(req.user!.branchId) } : { baseUrl: '', tokenSet: false, tokenTail: '', secretSet: false, webhookPath: '', publicUrl: '', webhookBase: await webhookBase(req.user!.branchId) };
  res.json(PROVIDERS.map((p) => { const r = have.get(p.code); return { code: p.code, name: p.name, configured: !!r, enabled: r ? !!r.enabled : false, autoAccept: r ? !!r.autoAccept : false, keyTail: r?.keyTail ?? null, ...(p.code === 'gizra' ? { gizra } : {}), ...(p.code === 'wolt' ? { wolt: { keySet: !!wolt?.apiKey, keyTail: (wolt?.apiKey || '').slice(-4), secretSet: !!wolt?.clientSecret, venueId: wolt?.venueId || '', publicUrl: wolt?.publicUrl || '', webhookPath: wolt?.hookId ? `/api/webhooks/wolt/${wolt.hookId}` : '', webhookBase: woltBase } } : {}) }; }));
});
// Gizra: address, token and signing secret (typed by the manager; a blank token / secret keeps the saved one; they are never sent back)
router.put('/gizra/config', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {};
  if (b.baseUrl !== undefined && b.baseUrl !== '' && !/^https:\/\/[^\s/]+/i.test(String(b.baseUrl)) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(String(b.baseUrl))) return res.status(400).json({ code: 'BAD_URL' });
  if (b.publicUrl !== undefined && b.publicUrl !== '' && !/^https:\/\/[^\s/]+\.[^\s/]+\/?$/i.test(String(b.publicUrl).trim())) return res.status(400).json({ code: 'BAD_URL' });
  await saveGizra(req.user!.branchId, { publicUrl: b.publicUrl, baseUrl: b.baseUrl, apiToken: b.apiToken, signingSecret: b.signingSecret });
  res.json({ success: true });
});
// Wolt: the API key from Wolt (typed by the manager, never sent back), our public address and Wolt's venue id; the client secret is made here and shown once
router.put('/wolt/config', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {};
  if (b.publicUrl !== undefined && b.publicUrl !== '' && !/^https:\/\/[^\s/]+\.[^\s/]+\/?$/i.test(String(b.publicUrl).trim())) return res.status(400).json({ code: 'BAD_URL' });
  await saveWolt(req.user!.branchId, { apiKey: b.apiKey, publicUrl: b.publicUrl, venueId: b.venueId });
  res.json({ success: true });
});
router.post('/wolt/secret', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => { res.json({ secret: await newWoltSecret(req.user!.branchId) }); });
// Gizra: is the token accepted? (reads the pause status)
router.get('/gizra/pause', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  try { const r = await gizraCall(req.user!.branchId, 'GET', '/restaurant/temporary-pause'); return res.status(r.status === 200 ? 200 : 502).json({ httpStatus: r.status, data: r.json?.data ?? null, msg: r.json?.msg || r.json?.message || null }); }
  catch (e: any) { return res.status(502).json({ code: e?.code || 'ERROR', msg: String(e?.message || e).slice(0, 150) }); }
});
router.post('/gizra/pause', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const t = String(req.body?.pauseType || ''); if (!['PAUSE_30', 'PAUSE_60', 'EARLY_CLOSE'].includes(t)) return res.status(400).json({ code: 'BAD_TYPE' });
  try { const r = await gizraCall(req.user!.branchId, 'POST', '/restaurant/temporary-pause', { pause_type: t, message_preset: ['busy', 'break', 'early_close', 'kitchen'].includes(req.body?.preset) ? req.body.preset : 'busy' }); return res.status(r.status < 300 ? 200 : 502).json({ httpStatus: r.status, msg: r.json?.msg || r.json?.message || null }); }
  catch (e: any) { return res.status(502).json({ code: e?.code || 'ERROR', msg: String(e?.message || e).slice(0, 150) }); }
});
router.delete('/gizra/pause', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  try { const r = await gizraCall(req.user!.branchId, 'DELETE', '/restaurant/temporary-pause'); return res.status(r.status < 300 ? 200 : 502).json({ httpStatus: r.status }); }
  catch (e: any) { return res.status(502).json({ code: e?.code || 'ERROR', msg: String(e?.message || e).slice(0, 150) }); }
});
router.put('/sources/:code', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const p = PROVIDERS.find((x) => x.code === req.params.code); if (!p) return res.status(404).json({ code: 'NOT_FOUND' });
  const b = req.body || {};
  await pool.execute('INSERT INTO delivery_sources (branch_id, code, name, enabled, auto_accept) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), auto_accept = VALUES(auto_accept)', [req.user!.branchId, p.code, p.name, b.enabled === false ? 0 : 1, b.autoAccept ? 1 : 0]);
  res.json({ success: true });
});
// a new key for the source: shown once (only its hash is kept)
router.post('/sources/:code/key', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const p = PROVIDERS.find((x) => x.code === req.params.code); if (!p) return res.status(404).json({ code: 'NOT_FOUND' });
  const key = newSourceKey();
  await pool.execute('INSERT INTO delivery_sources (branch_id, code, name, enabled, key_hash, key_tail) VALUES (?, ?, ?, 1, ?, ?) ON DUPLICATE KEY UPDATE key_hash = VALUES(key_hash), key_tail = VALUES(key_tail)', [req.user!.branchId, p.code, p.name, hashSourceKey(key), key.slice(-4)]);
  res.json({ key });
});

// ── mapping of the providers' dishes to menu dishes ──
router.get('/mapping', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(`SELECT m.id, m.source_code AS source, m.ext_item_id AS extId, m.ext_name AS extName, m.menu_item_id AS menuItemId, mi.name_primary AS menuName, m.seen
    FROM delivery_item_map m LEFT JOIN menu_items mi ON mi.id = m.menu_item_id WHERE m.branch_id = ? ORDER BY (m.menu_item_id IS NULL) DESC, m.source_code, m.ext_name LIMIT 500`, [req.user!.branchId]);
  res.json(rows);
});
router.put('/mapping/:id(\\d+)', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const mid = Number(req.body?.menuItemId) > 0 ? Number(req.body.menuItemId) : null;
  if (mid) { const [[m]]: any = await pool.execute('SELECT id FROM menu_items WHERE id = ?', [mid]); if (!m) return res.status(400).json({ code: 'BAD_ITEM' }); }
  await pool.execute('UPDATE delivery_item_map SET menu_item_id = ? WHERE id = ? AND branch_id = ?', [mid, Number(req.params.id), req.user!.branchId]);
  res.json({ success: true });
});

// a test order, as if a provider had sent it (uses the same path as the real ones)
router.post('/simulate', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId, src = PROVIDERS.some((p) => p.code === req.body?.source) ? String(req.body.source) : 'test';
  const [[cfg]]: any = await pool.execute('SELECT auto_accept AS a FROM delivery_sources WHERE branch_id = ? AND code = ?', [branchId, src]);
  const [mi]: any = await pool.execute('SELECT id, name_primary AS name, price FROM menu_items WHERE is_active = 1 ORDER BY id LIMIT 2');
  const o: InboundOrder = {
    externalId: `SIM-${Date.now().toString(36).toUpperCase()}`, kind: req.body?.kind === 'takeaway' ? 'takeaway' : 'delivery', customer: { name: 'Test Customer', phone: '0501234567' }, address: { street: 'Herzl 1', city: 'Tel Aviv', notes: 'Floor 2' },
    prepaid: req.body?.prepaid !== false, platformCourier: req.body?.platformCourier === true, deliveryFee: 10, promisedAt: new Date(Date.now() + 40 * 60000).toISOString(),
    items: [...mi.map((m: any) => ({ externalId: `SIM-${m.id}`, name: m.name, quantity: 1, price: Number(m.price) })), { externalId: 'SIM-UNMAPPED', name: 'Special Dish', quantity: 1, price: 25 }],
  };
  try { const r = await ingest(branchId, src, o, !!cfg?.a); res.status(201).json(r); } catch (e: any) { res.status(400).json({ code: e?.code || 'ERROR', error: String(e?.message || e) }); }
});

export default router;
