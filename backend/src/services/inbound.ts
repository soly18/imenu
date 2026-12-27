import crypto from 'crypto';
import { pool } from '../db/connection';
import { vatRateAt, effectiveRate } from './vat';
import { recalcOrderTotals, sendOrderToKitchen } from '../routes/orders';

/**
 * The one shape every provider is turned into before it enters the app.
 * (A provider's own format is converted by its adapter in `adapters` below; a customer's own site sends this shape directly.)
 */
export interface InboundOrder {
  externalId: string;
  kind?: 'delivery' | 'takeaway';
  customer?: { name?: string; phone?: string };
  address?: { street?: string; city?: string; notes?: string };
  promisedAt?: string | null;
  prepaid?: boolean;                 // the platform / site already collected the money
  platformCourier?: boolean;         // the platform delivers it (Wolt Drive…)
  deliveryFee?: number;
  note?: string;
  items: { externalId?: string; name: string; quantity?: number; price: number; notes?: string; options?: string[] }[];
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const hash = (k: string) => crypto.createHash('sha256').update(k).digest('hex');
export const newSourceKey = () => crypto.randomBytes(24).toString('hex');
export { hash as hashSourceKey };

export const PROVIDERS: { code: string; name: string }[] = [
  { code: 'wolt', name: 'Wolt' }, { code: '10bis', name: '10bis' }, { code: 'mishloha', name: 'Mishloha' }, { code: 'zaprest', name: 'Zap-rest' },
  { code: 'valuecard', name: 'Valuecard' }, { code: 'goodi', name: 'Goodi' }, { code: 'gizra', name: 'Gizra' }, { code: 'hadj', name: 'Hadj' }, { code: 'site', name: 'Own site' }, { code: 'test', name: 'Test' },
];

/** Provider adapters: turn a provider's own payload into an InboundOrder, and tell the provider what happened. Added one by one when the provider's documentation and access exist. */
export const adapters: Record<string, { normalize?: (raw: any) => InboundOrder; notify?: (branchId: number, ev: 'accepted' | 'rejected' | 'ready' | 'out' | 'delivered', d: { externalId: string; reason?: string }) => Promise<void> }> = {};

export async function findSourceByKey(code: string, key: string): Promise<{ branchId: number; autoAccept: boolean; enabled: boolean } | null> {
  if (!key) return null;
  const [[r]]: any = await pool.execute('SELECT branch_id AS branchId, auto_accept AS autoAccept, enabled FROM delivery_sources WHERE code = ? AND key_hash = ?', [code, hash(key)]);
  return r ? { branchId: r.branchId, autoAccept: !!r.autoAccept, enabled: !!r.enabled } : null;
}

/** Puts an incoming order into the app: an order with its lines, the delivery data, and (when the source is set to auto-accept) the kitchen tickets. Safe to call twice with the same externalId. */
export async function ingest(branchId: number, source: string, o: InboundOrder, autoAccept: boolean, raw?: any): Promise<{ orderId: number; duplicate: boolean; unmapped: number }> {
  const ext = String(o.externalId || '').slice(0, 80);
  if (!ext || !Array.isArray(o.items) || !o.items.length) throw Object.assign(new Error('Order needs an externalId and items'), { code: 'BAD_ORDER' });
  const [[dup]]: any = await pool.execute('SELECT order_id AS orderId FROM order_delivery WHERE branch_id = ? AND source = ? AND external_id = ?', [branchId, source, ext]);
  if (dup) return { orderId: dup.orderId, duplicate: true, unmapped: 0 };
  const [log]: any = await pool.execute('INSERT INTO inbound_orders (branch_id, source_code, external_id, payload) VALUES (?, ?, ?, ?)', [branchId, source, ext, JSON.stringify(raw ?? o).slice(0, 200000)]);
  try {
    const [[emp]]: any = await pool.execute("SELECT id FROM employees WHERE branch_id = ? AND is_active = 1 AND role IN ('admin','manager') ORDER BY id LIMIT 1", [branchId]);
    if (!emp) throw new Error('No manager to own the order');
    const kind = o.kind === 'takeaway' ? 'takeaway' : 'delivery';
    const conn = await pool.getConnection(); let orderId = 0;
    try {
      await conn.beginTransaction();
      await conn.execute('SELECT id FROM branches WHERE id = ? FOR UPDATE', [branchId]);
      const [[mx]]: any = await conn.execute('SELECT COALESCE(MAX(seq), 0) AS m FROM orders WHERE branch_id = ?', [branchId]);
      const [r]: any = await conn.execute('INSERT INTO orders (branch_id, order_number, seq, employee_id, order_type, guest_count) VALUES (?, ?, ?, ?, ?, 1)', [branchId, `${Date.now()}`, Number(mx.m) + 1, emp.id, kind]);
      orderId = r.insertId; await conn.commit();
    } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }

    const vat = await vatRateAt(branchId); let unmapped = 0;
    for (const it of o.items) {
      const qty = Math.max(1, Math.round(Number(it.quantity) || 1)), price = round2(Number(it.price) || 0), eid = String(it.externalId || it.name).slice(0, 80);
      const [[map]]: any = await pool.execute('SELECT menu_item_id AS mid FROM delivery_item_map WHERE branch_id = ? AND source_code = ? AND ext_item_id = ?', [branchId, source, eid]);
      let mid: number | null = map?.mid ?? null;
      if (!map) await pool.execute('INSERT INTO delivery_item_map (branch_id, source_code, ext_item_id, ext_name) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE seen = seen + 1', [branchId, source, eid, String(it.name).slice(0, 150)]);
      const notes = [...(it.options || []), it.notes].filter(Boolean).join(' · ').slice(0, 250) || null;
      if (mid) {
        const [[m]]: any = await pool.execute('SELECT name_primary AS n, name_secondary AS n2, vat_share AS vs, course FROM menu_items WHERE id = ?', [mid]);
        if (m) { await pool.execute(`INSERT INTO order_items (order_id, menu_item_id, name_primary, name_secondary, quantity, unit_price, total_price, notes, vat_rate, course) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [orderId, mid, m.n, m.n2, qty, price, round2(price * qty), notes, effectiveRate(vat, Number(m.vs)), m.course || null]); continue; }
        mid = null;
      }
      // not mapped yet: the line is kept (name and price as the provider sent them) and the board shows it needs mapping; it is not routed to a printer
      unmapped++;
      await pool.execute(`INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, notes, vat_rate, sent_to_kitchen) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 1)`, [orderId, `⚠ ${it.name}`.slice(0, 100), qty, price, round2(price * qty), notes, vat]);
    }
    const fee = round2(Number(o.deliveryFee) || 0); let feeItem: number | null = null;
    if (fee > 0) { const [f]: any = await pool.execute(`INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, vat_rate, sent_to_kitchen) VALUES (?, NULL, 'Delivery', 1, ?, ?, ?, 1)`, [orderId, fee, fee, vat]); feeItem = f.insertId; }
    const promised = o.promisedAt ? new Date(o.promisedAt) : null;
    await pool.execute(
      `INSERT INTO order_delivery (order_id, branch_id, kind, source, external_id, contact_name, phone, address, city, floor_notes, fee, fee_item_id, promised_at, courier_kind, pay_mode, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`,
      [orderId, branchId, kind, source, ext, o.customer?.name?.slice(0, 100) || null, String(o.customer?.phone || '').replace(/\D/g, '').slice(0, 20) || null, o.address?.street?.slice(0, 200) || null, o.address?.city?.slice(0, 80) || null,
       [o.address?.notes, o.note].filter(Boolean).join(' · ').slice(0, 200) || null, fee, feeItem, promised && !isNaN(promised.getTime()) ? promised : null, o.platformCourier ? 'platform' : 'own', o.prepaid ? 'prepaid' : 'at_door']);
    await recalcOrderTotals(orderId);
    await pool.execute("UPDATE inbound_orders SET status = 'accepted', order_id = ? WHERE id = ?", [orderId, log.insertId]);
    if (autoAccept) await acceptOrder(branchId, orderId, emp.id);
    return { orderId, duplicate: false, unmapped };
  } catch (e: any) {
    await pool.execute("UPDATE inbound_orders SET status = 'error', error = ? WHERE id = ?", [String(e?.message || e).slice(0, 250), log.insertId]);
    throw e;
  }
}

/** Accepting: the kitchen/stations get their tickets and the provider is told. */
export async function acceptOrder(branchId: number, orderId: number, employeeId: number): Promise<void> {
  await pool.execute("UPDATE order_delivery SET status = 'accepted' WHERE order_id = ? AND status = 'new'", [orderId]);
  try { await sendOrderToKitchen(orderId, branchId, employeeId); } catch (e: any) { console.warn('inbound: kitchen send failed:', String(e?.message || e).slice(0, 120)); }
  await tell(branchId, orderId, 'accepted');
}
export async function tell(branchId: number, orderId: number, ev: 'accepted' | 'rejected' | 'ready' | 'out' | 'delivered', reason?: string): Promise<void> {
  const [[d]]: any = await pool.execute('SELECT source, external_id AS externalId FROM order_delivery WHERE order_id = ? AND branch_id = ?', [orderId, branchId]);
  if (!d?.externalId) return;
  try { await adapters[d.source]?.notify?.(branchId, ev, { externalId: d.externalId, reason }); } catch (e: any) { console.warn(`inbound: could not tell ${d.source} (${ev}):`, String(e?.message || e).slice(0, 120)); }
}
