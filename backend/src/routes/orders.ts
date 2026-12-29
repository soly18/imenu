import { printBill, payToken, resolvePrinter, langOf as billLang } from '../services/documents';
import { printOrderSlips } from '../services/cardSlip';
import { loadSettings as loadMsgSettings } from '../services/messaging';
import { cleanCourse } from '../services/courses';
import { sliceFee, normalizeSlices, parseSlices } from '../services/pizza';
import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { getPeriodStart } from '../services/eodReport';
import { autoDocuments, langOf as docLang } from '../services/documents';
import { chargeOnAccount, creditCheck, managerPinOk, issueTabDocument } from '../services/customers';
import { vatRateAt, effectiveRate } from '../services/vat';
import { stopSessionsForOrder } from '../services/tableSessions';
import { printTickets } from '../services/bonPrinter';
import { getMode } from '../services/printPreview';
import { recordSale } from './sales';
import { itemFunctions, optionFunctions, splitByFunction, toPrinters, optionIdsOf, wholePizza } from '../services/printRouting';

const router = Router();

const PAYMENT_METHODS = [
  'cash', 'credit_card', 'cheque', 'voucher', 'tab_client', 'member_points', 'gift_card',
];

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** True when the order exists in this branch and can still be changed. */
async function isOpenOrder(orderId: string | number, branchId: number): Promise<boolean> {
  const [rows]: any = await pool.execute(
    `SELECT id FROM orders WHERE id = ? AND branch_id = ? AND status IN ('open','sent')`,
    [orderId, branchId]
  );
  return rows.length > 0;
}

const CLOSED = { error: 'Order not found or already closed' };

// GET /api/orders?status=open
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const { status, tableId } = req.query;
  const params: any[] = [req.user!.branchId];
  let where = 'o.branch_id = ?';
  if (status) { where += ' AND o.status = ?'; params.push(status); }
  if (tableId) { where += ' AND o.table_id = ?'; params.push(tableId); }

  const [orders]: any = await pool.execute(
    `SELECT o.id, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, o.table_id AS tableId, t.label AS tableLabel,
            o.employee_id AS employeeId, o.status, o.order_type AS orderType,
            o.guest_count AS guestCount, o.subtotal, o.discount_total AS discountTotal,
            o.vat_total AS vatTotal, o.total, o.opened_at AS openedAt, o.closed_at AS closedAt
     FROM orders o LEFT JOIN tables t ON t.id = o.table_id
     WHERE ${where} ORDER BY o.opened_at DESC`,
    params
  );
  return res.json(orders);
});


// GET /api/orders/search/options — what the search page offers in its pick-lists
router.get('/search/options', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId;
  const [employees]: any = await pool.execute(`SELECT DISTINCT e.id, CONCAT(e.first_name, ' ', e.last_name) AS name FROM orders o JOIN employees e ON e.id = o.employee_id WHERE o.branch_id = ? ORDER BY name`, [b]);
  const [tables]: any = await pool.execute(`SELECT t.id, t.label FROM tables t JOIN floor_plans f ON f.id = t.floor_plan_id WHERE f.branch_id = ? AND t.kind <> 'decor' ORDER BY t.label`, [b]);
  const [zs]: any = await pool.execute(`SELECT id, report_number AS number, period_start AS periodStart, period_end AS periodEnd FROM z_reports WHERE branch_id = ? ORDER BY report_number DESC LIMIT 500`, [b]);
  return res.json({ employees, tables, zReports: zs });
});

/** The WHERE of an order filter (shared by the search screen and the orders board). Needs the aliases o, t (tables), e (employees), z (z_reports). */
function orderFilter(q: Record<string, string>, b: number): { where: string[]; p: any[] } {
  const where: string[] = ['o.branch_id = ?']; const p: any[] = [b];
  const has = (k: string) => q[k] !== undefined && String(q[k]).trim() !== '';
  const isNum = (k: string) => has(k) && Number.isFinite(Number(q[k]));
  const dt = (v: string) => String(v).replace('T', ' ').slice(0, 19);
  const dateCol = q.dateField === 'closed' ? 'o.closed_at' : 'o.opened_at';

  if (has('from')) { where.push(`${dateCol} >= ?`); p.push(dt(q.from)); }
  if (has('to')) { where.push(`${dateCol} <= ?`); p.push(dt(q.to).length === 16 ? dt(q.to) + ':59' : dt(q.to)); }
  if (isNum('minTotal')) { where.push('o.total >= ?'); p.push(Number(q.minTotal)); }
  if (isNum('maxTotal')) { where.push('o.total <= ?'); p.push(Number(q.maxTotal)); }
  if (has('status')) { const st = q.status.split(',').filter((x) => ['open', 'sent', 'paid', 'cancelled', 'void'].includes(x)); if (st.length) { where.push(`o.status IN (${st.map(() => '?').join(',')})`); p.push(...st); } }
  if (isNum('employeeId')) { where.push('o.employee_id = ?'); p.push(Number(q.employeeId)); }
  if (isNum('tableId')) { where.push('o.table_id = ?'); p.push(Number(q.tableId)); }
  if (has('type') && ['dine_in', 'takeaway', 'delivery', 'bar'].includes(q.type)) { where.push('o.order_type = ?'); p.push(q.type); }
  if (has('method')) { where.push('EXISTS (SELECT 1 FROM payments pm WHERE pm.order_id = o.id AND pm.method = ?)'); p.push(q.method); }
  if (isNum('orderNo')) { where.push('(o.seq = ? OR o.order_number = ?)'); p.push(Number(q.orderNo), String(q.orderNo)); }
  if (isNum('docNo') || has('docType')) {
    let c = 'EXISTS (SELECT 1 FROM documents d WHERE d.order_id = o.id'; const dp: any[] = [];
    if (isNum('docNo')) { c += ' AND d.seq = ?'; dp.push(Number(q.docNo)); }
    if (has('docType')) { c += ' AND d.doc_type = ?'; dp.push(q.docType); }
    where.push(c + ')'); p.push(...dp);
  }
  if (has('customer')) { const l = `%${q.customer}%`; where.push('EXISTS (SELECT 1 FROM documents d WHERE d.order_id = o.id AND (d.customer_name LIKE ? OR d.customer_tax_id LIKE ? OR d.customer_phone LIKE ?))'); p.push(l, l, l); }
  if (has('item')) { const l = `%${q.item}%`; where.push('EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND (oi.name_primary LIKE ? OR oi.name_secondary LIKE ? OR oi.notes LIKE ?))'); p.push(l, l, l); }
  if (has('notes')) { where.push('o.notes LIKE ?'); p.push(`%${q.notes}%`); }
  // Z reports: one report, a range of reports, or "not in any Z yet"
  if (q.noZ === '1') where.push('o.z_report_id IS NULL');
  else if (isNum('zFrom') || isNum('zTo')) {
    if (isNum('zFrom')) { where.push('z.report_number >= ?'); p.push(Number(q.zFrom)); }
    if (isNum('zTo')) { where.push('z.report_number <= ?'); p.push(Number(q.zTo)); }
  }
  // free text: matches any of the visible fields
  if (has('q')) {
    const t = String(q.q).trim(), l = `%${t}%`, or: string[] = [
      'CAST(o.seq AS CHAR) LIKE ?', 'o.order_number LIKE ?', 't.label LIKE ?', "CONCAT(e.first_name, ' ', e.last_name) LIKE ?", 'o.notes LIKE ?',
      'EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND (oi.name_primary LIKE ? OR oi.name_secondary LIKE ? OR oi.notes LIKE ?))',
      'EXISTS (SELECT 1 FROM documents d WHERE d.order_id = o.id AND (d.customer_name LIKE ? OR d.customer_tax_id LIKE ? OR d.customer_phone LIKE ? OR CAST(d.seq AS CHAR) = ?))',
      'EXISTS (SELECT 1 FROM order_item_choices oc JOIN order_items oi2 ON oi2.id = oc.order_item_id WHERE oi2.order_id = o.id AND oc.name_primary LIKE ?)',
    ];
    const qp: any[] = [l, l, l, l, l, l, l, l, l, l, l, t, l];
    if (Number.isFinite(Number(t)) && t !== '') { or.push('o.total = ?'); qp.push(Number(t)); }
    where.push('(' + or.join(' OR ') + ')'); p.push(...qp);
  }
  return { where, p };
}

// GET /api/orders/search — any order of the branch, filtered on any of its fields (all filters are optional and combine with AND)
router.get('/search', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, q = req.query as Record<string, string>;
  const { where, p } = orderFilter(q, b);

  const from = `FROM orders o LEFT JOIN tables t ON t.id = o.table_id JOIN employees e ON e.id = o.employee_id LEFT JOIN z_reports z ON z.id = o.z_report_id WHERE ${where.join(' AND ')}`;
  const [[sum]]: any = await pool.execute(`SELECT COUNT(*) AS n, COALESCE(SUM(o.total), 0) AS total ${from}`, p);
  const limit = Math.max(1, Math.min(200, Number(q.limit) || 50)), offset = Math.max(0, (Number(q.page) || 0)) * limit;
  const sorts: Record<string, string> = { date: 'o.opened_at', total: 'o.total', number: 'o.seq', waiter: 'e.first_name', z: 'z.report_number' };
  const order = `${sorts[q.sort] || 'o.opened_at'} ${q.dir === 'asc' ? 'ASC' : 'DESC'}, o.id DESC`;
  const [rows]: any = await pool.execute(
    `SELECT o.id, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, t.label AS tableLabel, o.status, o.order_type AS orderType,
            CONCAT(e.first_name, ' ', e.last_name) AS employeeName, o.guest_count AS guestCount, o.subtotal, o.discount_total AS discountTotal, o.line_discount_total AS lineDiscountTotal,
            o.vat_total AS vatTotal, o.total, o.tip_total AS tipTotal, o.notes, o.opened_at AS openedAt, o.closed_at AS closedAt, z.report_number AS zNumber,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.is_voided = 0) AS itemCount,
            (SELECT GROUP_CONCAT(DISTINCT pm.method ORDER BY pm.id) FROM payments pm WHERE pm.order_id = o.id) AS methods,
            (SELECT GROUP_CONCAT(CONCAT(d.doc_type, ':', d.seq) ORDER BY d.id) FROM documents d WHERE d.order_id = o.id) AS docs,
            (SELECT d.customer_name FROM documents d WHERE d.order_id = o.id AND d.customer_name IS NOT NULL ORDER BY d.id DESC LIMIT 1) AS customer
     ${from} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, p);
  return res.json({
    total: Number(sum.n), sum: round2(Number(sum.total)), page: Math.floor(offset / limit), limit,
    rows: rows.map((r: any) => ({
      ...r, subtotal: Number(r.subtotal), discountTotal: Number(r.discountTotal), lineDiscountTotal: Number(r.lineDiscountTotal || 0), vatTotal: Number(r.vatTotal), total: Number(r.total), tipTotal: Number(r.tipTotal || 0), itemCount: Number(r.itemCount),
      methods: r.methods ? String(r.methods).split(',') : [], docs: r.docs ? String(r.docs).split(',').map((x: string) => { const [type, no] = x.split(':'); return { type, number: Number(no) }; }) : [],
    })),
  });
});

// GET /api/orders/board — every order of the current period for the whole branch, with employee name.
// Period = open/sent orders + paid orders not yet in a Z + orders cancelled since the last Z.
router.get('/board', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId, q = req.query as Record<string, string>;
  const SEL = `SELECT o.id, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, t.label AS tableLabel,
            o.employee_id AS employeeId, CONCAT(e.first_name, ' ', e.last_name) AS employeeName,
            o.status, o.order_type AS orderType, o.guest_count AS guestCount, o.total,
            o.opened_at AS openedAt, o.closed_at AS closedAt,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.is_voided = 0) AS itemCount,
            (SELECT GROUP_CONCAT(DISTINCT pm.method ORDER BY pm.id) FROM payments pm WHERE pm.order_id = o.id) AS methods,
            (SELECT GROUP_CONCAT(CONCAT(d.doc_type, ':', d.seq) ORDER BY d.id) FROM documents d WHERE d.order_id = o.id) AS docs,
            (SELECT d.customer_name FROM documents d WHERE d.order_id = o.id AND d.customer_name IS NOT NULL ORDER BY d.id DESC LIMIT 1) AS customer`;
  const JOINS = `FROM orders o LEFT JOIN tables t ON t.id = o.table_id JOIN employees e ON e.id = o.employee_id LEFT JOIN z_reports z ON z.id = o.z_report_id`;
  const FILTERS = ['from', 'to', 'employeeId', 'method', 'docNo', 'docType', 'q', 'customer', 'orderNo', 'type', 'minTotal', 'maxTotal', 'tableId', 'item', 'notes'];
  const filtered = FILTERS.some((k) => q[k] !== undefined && String(q[k]).trim() !== '');
  let rows: any[];
  if (filtered) {
    // a filter looks through every order of the branch (any date), newest first
    const { where, p } = orderFilter(q, branchId);
    [rows] = await pool.execute(`${SEL} ${JOINS} WHERE ${where.join(' AND ')} ORDER BY o.opened_at DESC, o.id DESC LIMIT 400`, p) as any;
  } else {
    const since = await getPeriodStart(pool, branchId);
    [rows] = await pool.execute(
      `${SEL} ${JOINS}
       WHERE o.branch_id = ?
         AND ( o.status IN ('open','sent')
            OR (o.status = 'paid' AND o.z_report_id IS NULL)
            OR (o.status IN ('cancelled','void') AND o.closed_at >= ?) )
       ORDER BY o.opened_at DESC`,
      [branchId, since]) as any;
  }
  return res.json(rows.map((r: any) => ({
    ...r, total: Number(r.total), itemCount: Number(r.itemCount),
    methods: r.methods ? String(r.methods).split(',') : [],
    docs: r.docs ? String(r.docs).split(',').map((x: string) => { const [type, no] = x.split(':'); return { type, number: Number(no) }; }) : [],
  })));
});

// GET /api/orders/:id  (full order with items)
router.get('/:id', authenticate, async (req: AuthRequest, res: Response) => {
  const [orders]: any = await pool.execute(
    `SELECT o.*, t.label AS tableLabel, t.floor_plan_id AS planId, CONCAT(e.first_name, ' ', e.last_name) AS employeeName FROM orders o
     LEFT JOIN tables t ON t.id = o.table_id
     LEFT JOIN employees e ON e.id = o.employee_id
     WHERE o.id = ? AND o.branch_id = ?`,
    [req.params.id, req.user!.branchId]
  );
  if (!orders.length) return res.status(404).json({ error: 'Order not found' });

  const [items]: any = await pool.execute(
    `SELECT oi.id, oi.order_id AS orderId, oi.menu_item_id AS menuItemId,
            oi.name_primary AS namePrimary, oi.name_secondary AS nameSecondary, mi.name_ar AS nameAr, mi.name_ru AS nameRu,
            oi.quantity, oi.unit_price AS unitPrice, oi.total_price AS totalPrice, mi.weight_per100 AS weightPer100,
            oi.discount_type AS discountType, oi.discount_value AS discountValue, oi.discount_amount AS discountAmount, oi.discount_label AS discountLabel,
            oi.notes, oi.tare_of AS tareOf, oi.is_voided AS isVoided, oi.sent_to_kitchen AS sentToKitchen, oi.kitchen_dirty AS kitchenDirty, oi.course, oi.held, oi.fired_at AS firedAt, oi.created_at AS addedAt, COALESCE(oi.vat_rate, mi.vat_rate) AS vatRate, mi.is_pizza AS isPizza, mi.weight_item AS weightItem, mi.pizza_slices AS pizzaSlices, mi.pizza_pricing AS pizzaPricing,
            (SELECT MAX(kt.created_at) FROM kitchen_tickets kt WHERE kt.order_item_id = oi.id) AS printedAt,
            (SELECT kt.print_status FROM kitchen_tickets kt WHERE kt.order_item_id = oi.id AND kt.print_status IS NOT NULL ORDER BY kt.id DESC LIMIT 1) AS printStatus,
            EXISTS (SELECT 1 FROM item_choice_groups ig JOIN choice_groups cg ON cg.id = ig.group_id WHERE ig.item_id = oi.menu_item_id AND cg.is_active = 1) AS hasChoices
     FROM order_items oi LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
     WHERE oi.order_id = ? AND oi.is_voided = 0 ORDER BY oi.id DESC`,   // newest line first
    [req.params.id]
  );
  const [choiceRows]: any = await pool.execute(
    `SELECT oic.order_item_id AS orderItemId, oic.choice_id AS choiceId,
            oic.name_primary AS namePrimary, co.name_secondary AS nameSecondary, co.name_ar AS nameAr, co.name_ru AS nameRu, oic.extra_price AS extraPrice, oic.slices AS slices, oic.slice_total AS sliceTotal
     FROM order_item_choices oic JOIN order_items oi ON oi.id = oic.order_item_id
     LEFT JOIN choice_options co ON co.id = oic.choice_id
     WHERE oi.order_id = ?`,
    [req.params.id]
  );
  for (const it of items) it.choices = choiceRows.filter((c: any) => c.orderItemId === it.id).map((c: any) => ({ ...c, slices: parseSlices(c.slices), sliceTotal: c.sliceTotal == null ? null : Number(c.sliceTotal) }));
  for (const it of items) { it.discountAmount = Number(it.discountAmount || 0); it.discountValue = it.discountValue == null ? null : Number(it.discountValue); it.hasChoices = !!it.hasChoices; it.isPizza = !!it.isPizza; it.pizzaSlices = it.isPizza ? Number(it.pizzaSlices) || 8 : null; it.sentToKitchen = !!it.sentToKitchen; it.kitchenDirty = !!it.kitchenDirty; }
  // the line price shown includes its paid options (stored total_price stays the base price × quantity; recalcOrder adds the options)
  for (const it of items) it.totalPrice = round2(Number(it.totalPrice) + it.choices.reduce((n: number, c: any) => n + Number(c.extraPrice || 0), 0) * Number(it.quantity));

  const [discounts]: any = await pool.execute(
    `SELECT id, type, value, label, applied_by AS appliedBy FROM order_discounts WHERE order_id = ?`,
    [req.params.id]
  );

  const o = orders[0];
  const [payRows]: any = await pool.execute('SELECT method, amount, reference FROM payments WHERE order_id = ? ORDER BY id', [req.params.id]);
  const [docRows]: any = await pool.execute('SELECT id, doc_type AS type, seq AS number, customer_name AS customerName, customer_phone AS customerPhone, total FROM documents WHERE order_id = ? AND branch_id = ? ORDER BY id', [req.params.id, req.user!.branchId]);
  return res.json({ ...o, closedAt: o.closed_at, payments: payRows.map((r: any) => ({ ...r, amount: Number(r.amount) })), documents: docRows.map((r: any) => ({ ...r, total: Number(r.total) })), guestCount: o.guest_count, orderNumber: o.seq ? String(o.seq) : o.order_number, openedAt: o.opened_at, subtotal: Number(o.subtotal), discountTotal: Number(o.discount_total), roundingTotal: Number(o.rounding_total || 0), lineDiscountTotal: Number(o.line_discount_total || 0), vatTotal: Number(o.vat_total), total: Number(o.total), tipTotal: Number(o.tip_total || 0), tableId: o.table_id ?? undefined, items, discounts: discounts.map((d: any) => ({ ...d, value: Number(d.value) })) });
});

// POST /api/orders  (open new order)
// With a tableId: if the table already has an open order, that order is returned
// (existing: true) instead of creating a second one.
router.post('/', authenticate, async (req: AuthRequest, res: Response) => {
  const { tableId, orderType = 'dine_in', guestCount = 1 } = req.body;
  const branchId = req.user!.branchId;
  // the waiter of the order (chosen when a table is opened); by default the person who is signed in
  let waiterId = req.user!.employeeId;
  if (req.body?.waiterId && Number(req.body.waiterId) !== waiterId) {
    const [w]: any = await pool.execute("SELECT id FROM employees WHERE id = ? AND branch_id = ? AND is_active = 1 AND role IN ('waiter','cashier','manager','admin')", [Number(req.body.waiterId), branchId]);
    if (!w.length) return res.status(400).json({ code: 'BAD_WAITER' });
    waiterId = w[0].id;
  }
  const guests = Math.min(99, Math.max(1, Math.round(Number(guestCount)) || 1));
  let plId: number | null = null;       // a snooker table opened with another price list than its own
  if (tableId && Number(req.body?.pricelistId) > 0) { const [pl]: any = await pool.execute('SELECT id FROM snooker_pricelists WHERE id = ? AND branch_id = ?', [Number(req.body.pricelistId), branchId]); plId = pl[0]?.id ?? null; }
  const orderNumber = `${Date.now()}`;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (tableId) {
      // lock the table row so two waiters tapping the same table cannot both create an order
      const [t]: any = await conn.execute(
        `SELECT t.id FROM tables t JOIN floor_plans f ON f.id = t.floor_plan_id
         WHERE t.id = ? AND f.branch_id = ? AND t.kind <> 'decor' FOR UPDATE`, [tableId, branchId]);
      if (!t.length) { await conn.rollback(); return res.status(404).json({ error: 'Table not found' }); }
      const [ex]: any = await conn.execute(
        `SELECT id, COALESCE(CAST(seq AS CHAR), order_number) AS orderNumber FROM orders
         WHERE table_id = ? AND branch_id = ? AND status IN ('open','sent')
         ORDER BY opened_at DESC LIMIT 1`, [tableId, branchId]);
      if (ex.length) { await conn.commit(); return res.json({ ...ex[0], existing: true }); }
    }
    // the number the staff sees: 1, 2, 3… one counter per branch that never restarts (the branch row is locked so two orders never get the same number)
    await conn.execute('SELECT id FROM branches WHERE id = ? FOR UPDATE', [branchId]);
    const [[mx]]: any = await conn.execute('SELECT COALESCE(MAX(seq), 0) AS m FROM orders WHERE branch_id = ?', [branchId]);
    const seq = Number(mx.m) + 1;
    const [result]: any = await conn.execute(
      `INSERT INTO orders (branch_id, order_number, seq, table_id, employee_id, order_type, guest_count, pricelist_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [branchId, orderNumber, seq, tableId || null, waiterId, orderType, guests, plId]
    );
    await conn.commit();
    return res.status(201).json({ id: result.insertId, orderNumber: String(seq) });
  } catch (e) {
    await conn.rollback();
    console.error(e);
    return res.status(500).json({ error: 'Could not create order' });
  } finally {
    conn.release();
  }
});

router.post('/:id/items', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);

  const { menuItemId, choices, notes } = req.body;
  let quantity = Number(req.body.quantity ?? 1);
  if (!(quantity > 0)) return res.status(400).json({ error: 'Quantity must be positive' });

  const [menu]: any = await pool.execute(
    `SELECT mi.id, mi.name_primary, mi.name_secondary, mi.price, mi.vat_share, mi.weight_item AS weightItem, mi.weight_per100 AS weightPer100, mi.allow_tare AS allowTare, mi.course
     FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id
     WHERE mi.id = ? AND mi.is_active = 1 AND mg.branch_id = ?`,
    [menuItemId, req.user!.branchId]
  );
  if (!menu.length) return res.status(404).json({ error: 'Menu item not found' });
  const m = menu[0];
  // "This sale only" (long-press on the POS item box): a manager / admin sets the price of this line; the menu price stays as it is
  if (req.body.priceOverride != null) {
    const po = Math.round(Number(req.body.priceOverride) * 100) / 100;
    if (!['admin', 'manager'].includes(req.user!.role)) return res.status(403).json({ code: 'FORBIDDEN' });
    if (!Number.isFinite(po) || po < 0 || po >= 100000) return res.status(400).json({ code: 'BAD_PRICE' });
    m.price = po;
  }
  // a weight item priced per 100 g: the order line always keeps the price per kilogram (quantity is in kg), so totals, bills and reports need no change
  const kgPrice = m.weightItem && m.weightPer100 ? Math.round(Number(m.price) * 1000) / 100 : Number(m.price);
  quantity = m.weightItem ? Math.round(quantity * 1000) / 1000 : Math.round(quantity);       // a weight item: kilograms with grams; any other dish: whole units
  if (!(quantity > 0) || quantity > 99999) return res.status(400).json({ error: 'Quantity must be positive' });

  // Validate the selected options against the item's option groups (mandatory / max rules) before creating the line
  const chk = await pickOptions(m.id, toPicks(choices));
  if ('error' in chk) return res.status(400).json(chk.error);
  const options = chk.options;

  const [itemRes]: any = await pool.execute(
    `INSERT INTO order_items (order_id, menu_item_id, name_primary, name_secondary, quantity, unit_price, total_price, notes, vat_rate, course)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.params.id, m.id, m.name_primary, m.name_secondary, quantity, kgPrice,
     round2(kgPrice * quantity), notes || null, effectiveRate(await vatRateAt(req.user!.branchId), Number(m.vat_share)), m.course || null]
  );
  const orderItemId = itemRes.insertId;
  for (const o of options) await insertChoice(orderItemId, o);

  // A package (tare) was chosen for a weighed item: a MINUS line takes its value off the order.
  // branches.tare_mode: 'price' = the package price of the tares table, 'weight' = package weight x the item's price per kg.
  let tareLineId: number | null = null;
  const tareId = Number(req.body.tareId);
  if (m.weightItem && m.allowTare !== 0 && Number.isInteger(tareId) && tareId > 0) {
    const [[tr]]: any = await pool.execute('SELECT name, tare_kg AS kg, price FROM tares WHERE id = ? AND branch_id = ?', [tareId, req.user!.branchId]);
    if (tr) {
      const [[bm]]: any = await pool.execute('SELECT tare_mode AS mode, tares_enabled AS enabled FROM branches WHERE id = ?', [req.user!.branchId]);
      const amount = !bm?.enabled ? 0 : bm?.mode === 'price' ? round2(Number(tr.price)) : round2(Number(tr.kg) * kgPrice);
      if (amount > 0) {
        const label = String(req.body.tareLabel ?? '').trim().slice(0, 20);
        const [t]: any = await pool.execute(
          `INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, notes, vat_rate, sent_to_kitchen, tare_of) VALUES (?, NULL, ?, 1, ?, ?, NULL, ?, 1, ?)`,
          [req.params.id, `${label ? label + ' ' : ''}${tr.name}`.slice(0, 100), -amount, -amount, effectiveRate(await vatRateAt(req.user!.branchId), Number(m.vat_share)), orderItemId]);
        tareLineId = t.insertId;
      }
    }
  }

  await recalcOrder(req.params.id);
  return res.status(201).json({ id: orderItemId, tareLineId });
});

// PUT /api/orders/:id/items/:itemId  (change quantity)
// POST /api/orders/:id/items/general { amount, note?, name?, vat: true|false | vatRate? } — an amount that is not a menu dish (negative = a deduction).
// It never goes to a printer; VAT is the branch rate or 0 (exempt).
router.post('/:id/items/general', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const amount = round2(Number(req.body?.amount));
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 100000) return res.status(400).json({ code: 'BAD_AMOUNT' });
  const name = String(req.body?.name ?? '').trim().slice(0, 100) || 'General item';
  const note = req.body?.note ? String(req.body.note).trim().slice(0, 250) : null;
  let vat = 0;
  if (req.body?.vat !== false) vat = await vatRateAt(req.user!.branchId);
  const [r]: any = await pool.execute(
    `INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, notes, vat_rate, sent_to_kitchen) VALUES (?, NULL, ?, 1, ?, ?, ?, ?, 1)`,
    [req.params.id, name, amount, amount, note, vat]);
  await recalcOrder(req.params.id);
  return res.status(201).json({ id: r.insertId });
});

router.put('/:id/items/:itemId', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  let quantity = Number(req.body.quantity);
  if (!(quantity > 0)) return res.status(400).json({ error: 'Quantity must be positive' });
  { const [w]: any = await pool.execute('SELECT mi.weight_item AS w FROM order_items oi JOIN menu_items mi ON mi.id = oi.menu_item_id WHERE oi.id = ? AND oi.order_id = ?', [req.params.itemId, req.params.id]);
    quantity = w.length && w[0].w ? Math.round(quantity * 1000) / 1000 : Math.round(quantity);       // weight items keep grams, other dishes whole units
    if (!(quantity > 0) || quantity > 99999) return res.status(400).json({ error: 'Quantity must be positive' }); }
  { const [g]: any = await pool.execute('SELECT 1 FROM order_items WHERE id = ? AND order_id = ? AND menu_item_id IS NULL', [req.params.itemId, req.params.id]); if (g.length) return res.status(400).json({ code: 'GENERAL_ITEM' }); }   // a general amount has no quantity
  // a line the kitchen already has: remember the quantity (and add-ons) they were told before it changes
  await pool.execute(
    `UPDATE order_items SET kitchen_qty = quantity, kitchen_choices = COALESCE(kitchen_choices, ?)
      WHERE id = ? AND order_id = ? AND is_voided = 0 AND sent_to_kitchen = 1 AND kitchen_qty IS NULL`,
    [JSON.stringify(await currentChoices(Number(req.params.itemId))), req.params.itemId, req.params.id]);
  await pool.execute(
    `UPDATE order_items SET quantity = ?, total_price = ROUND(unit_price * ?, 2)
     WHERE id = ? AND order_id = ? AND is_voided = 0`,
    [quantity, quantity, req.params.itemId, req.params.id]
  );
  await refreshDirty(Number(req.params.itemId));
  await recalcOrder(req.params.id);
  return res.json({ success: true });
});

// PUT /api/orders/:id/items/:itemId/notes  { notes }  (a remark on a dish: "no onion", "well done" — empty clears it). A line the kitchen already has is flagged to be sent again.
router.put('/:id/items/:itemId/notes', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const notes = String(req.body?.notes ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
  const [rows]: any = await pool.execute('SELECT id, notes, sent_to_kitchen AS sent FROM order_items WHERE id = ? AND order_id = ? AND is_voided = 0 AND menu_item_id IS NOT NULL', [req.params.itemId, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Item not found' });
  if ((rows[0].notes || null) === notes) return res.json({ success: true });
  await pool.execute('UPDATE order_items SET notes = ?, kitchen_dirty = IF(sent_to_kitchen = 1, 1, kitchen_dirty) WHERE id = ?', [notes, rows[0].id]);
  return res.json({ success: true });
});

// PUT /api/orders/:id/items/:itemId/choices  { choices: [optionId…] }  (change the add-ons of a line not yet sent to the kitchen)
router.put('/:id/items/:itemId/choices', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const [rows]: any = await pool.execute('SELECT id, menu_item_id AS menuItemId, sent_to_kitchen AS sent FROM order_items WHERE id = ? AND order_id = ? AND is_voided = 0', [req.params.itemId, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Item not found' });
  const chk = await pickOptions(rows[0].menuItemId, toPicks(req.body?.choices));
  if ('error' in chk) return res.status(400).json(chk.error);
  // a line the kitchen already has: remember what they were told, and flag the line as changed until it is sent again
  if (rows[0].sent) {
    const [[cur]]: any = await pool.execute('SELECT kitchen_choices AS kc FROM order_items WHERE id = ?', [rows[0].id]);
    if (cur.kc == null) await pool.execute('UPDATE order_items SET kitchen_choices = ? WHERE id = ?', [JSON.stringify(await currentChoices(rows[0].id)), rows[0].id]);
    await pool.execute('UPDATE order_items SET kitchen_qty = quantity WHERE id = ? AND kitchen_qty IS NULL', [rows[0].id]);
  }
  await pool.execute('DELETE FROM order_item_choices WHERE order_item_id = ?', [rows[0].id]);
  for (const o of chk.options) await insertChoice(rows[0].id, o);
  await refreshDirty(rows[0].id);
  await recalcOrder(req.params.id);
  return res.json({ success: true });
});

// DELETE /api/orders/:id/items/:itemId  (void item)
router.delete('/:id/items/:itemId', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const { reason } = req.body || {};
  const lang = langOf(req.body?.lang);
  const [was]: any = await pool.execute('SELECT id, menu_item_id AS itemId, COALESCE(kitchen_qty, quantity) AS quantity, sent_to_kitchen AS sent, kitchen_choices AS kc FROM order_items WHERE id = ? AND order_id = ? AND is_voided = 0', [req.params.itemId, req.params.id]);
  if (was.length && was[0].sent && was[0].itemId) {
    // the cancel goes to every station that got the dish (or one of its add-ons)
    const snap: Snap = was[0].kc ? JSON.parse(was[0].kc) : await currentChoices(was[0].id);
    const split = wholePizza(await toPrinters(splitByFunction(await itemFunctions(req.user!.branchId, was[0].itemId), snap, await optionFunctions(optionIdsOf(snap))), await orderTerminal(req.params.id, req.user!.branchId, null)), snap);
    const made: number[] = [];
    for (const [p, part] of split) {
      const [r]: any = await pool.execute(`INSERT INTO kitchen_tickets (branch_id, printer_id, order_id, order_item_id, kind, quantity, old_choices, created_by, lang) VALUES (?, ?, ?, ?, 'cancel', ?, ?, ?, ?)`,
        [req.user!.branchId, p, req.params.id, was[0].id, was[0].quantity, JSON.stringify(part.choices), req.user!.employeeId, lang]);
      made.push(r.insertId);
    }
    void printTickets(made);
  }
  await pool.execute(
    `UPDATE order_items SET is_voided = 1, void_reason = ?, void_by = ?, voided_at = NOW()
     WHERE (id = ? OR tare_of = ?) AND order_id = ? AND is_voided = 0`,           // a weighed item takes its package (tare) line with it
    [reason || 'voided', req.user!.employeeId, req.params.itemId, req.params.itemId, req.params.id]
  );
  await recalcOrder(req.params.id);
  return res.json({ success: true });
});

/** The language a bon is printed in: the one the app was in when the order was sent (he / en / ar / ru). */
const langOf = (v: any): string | null => (['he', 'en', 'ar', 'ru'].includes(String(v)) ? String(v) : null);

/** The terminal an order prints from: fixed by the first send (or the one the device says it is), so changes and cancels go to the same printers. */
async function orderTerminal(orderId: string | number, branchId: number, wanted: any): Promise<number | null> {
  const [[o]]: any = await pool.execute('SELECT terminal_id AS t FROM orders WHERE id = ? AND branch_id = ?', [orderId, branchId]);
  if (o?.t) return o.t;
  const id = Number(wanted);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [ok]: any = await pool.execute('SELECT id FROM terminals WHERE id = ? AND branch_id = ?', [id, branchId]);
  if (!ok.length) return null;
  await pool.execute('UPDATE orders SET terminal_id = ? WHERE id = ?', [id, orderId]);
  return id;
}

/** Makes the kitchen tickets of the order's pending lines (all of them, or only `only`) and prints them. `fired` marks them as a FIRE of held courses. */
async function sendLines(req: AuthRequest, opts: { reprint: boolean; only?: number[]; fired?: boolean }): Promise<number> {
  const branchId = req.user!.branchId, reprint = opts.reprint;
  const terminalId = await orderTerminal(req.params.id, branchId, req.body?.terminalId);
  const [lines]: any = await pool.execute(
    `SELECT id, menu_item_id AS itemId, quantity, ${reprint ? '0' : 'sent_to_kitchen'} AS sent, kitchen_qty AS kq, kitchen_choices AS kc, course FROM order_items
      WHERE order_id = ? AND is_voided = 0 AND held = 0${reprint ? '' : ' AND (sent_to_kitchen = 0 OR kitchen_dirty = 1)'}${opts.only ? ' AND id IN (' + (opts.only.length ? opts.only.map(Number).join(',') : '0') + ')' : ''}
      ORDER BY id`, [req.params.id]);
  let tickets = 0; const madeIds: number[] = []; const sendLang = langOf(req.body?.lang);
  for (const l of lines) {
    const now = await currentChoices(l.id);
    const oldC: Snap = l.sent ? JSON.parse(l.kc || '[]') : [];
    // each station (printer / KDS tab) gets its own ticket: the dish and add-ons routed to it
    const itemF = await itemFunctions(branchId, l.itemId);
    const opt = await optionFunctions(optionIdsOf(now, oldC));
    const newSplit = wholePizza(await toPrinters(splitByFunction(itemF, now, opt), terminalId), now), oldSplit = wholePizza(await toPrinters(splitByFunction(itemF, oldC, opt), terminalId), oldC);
    const ins = async (printer: number | null, kind: string, oldCh: Snap | null, newCh: Snap, oldQty: number | null) => {
      tickets++;
      const [r]: any = await pool.execute(
        `INSERT INTO kitchen_tickets (branch_id, printer_id, order_id, order_item_id, kind, quantity, old_quantity, old_choices, new_choices, created_by, lang, course, fired) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [branchId, printer, req.params.id, l.id, kind, l.quantity, oldQty, oldCh ? JSON.stringify(oldCh) : null, JSON.stringify(newCh), req.user!.employeeId, sendLang, l.course || null, opts.fired ? 1 : 0]);
      madeIds.push(r.insertId);
    };
    if (!l.sent) { for (const [p, part] of newSplit) await ins(p, 'new', null, part.choices, null); }
    else {
      const qtyChanged = l.kq != null && Number(l.kq) !== Number(l.quantity);
      for (const p of new Set([...newSplit.keys(), ...oldSplit.keys()])) {
        const n = newSplit.get(p), o = oldSplit.get(p);
        const qtyHere = qtyChanged && !!n?.item;
        if (qtyHere || !sameSnap(o?.choices || [], n?.choices || [])) await ins(p, 'change', o?.choices || [], n?.choices || [], qtyHere ? Number(l.kq) : null);
      }
    }
    if (!reprint) await pool.execute('UPDATE order_items SET sent_to_kitchen = 1, sent_at = COALESCE(sent_at, NOW()), kitchen_choices = ?, kitchen_qty = quantity, kitchen_dirty = 0 WHERE id = ?', [JSON.stringify(now), l.id]);
  }
  if (!reprint && lines.length) await pool.execute(`UPDATE orders SET status = 'sent', sent_at = COALESCE(sent_at, NOW()) WHERE id = ?`, [req.params.id]);
  void printTickets(madeIds);      // paper bons for network printers (KDS tabs need nothing); never blocks or fails the send
  return tickets;
}

// POST /api/orders/:id/send  { hold?: string[] }  (send to kitchen)
// hold = courses (table meals only, when the branch works with courses) that are kept back as "held" until someone FIREs them.
router.post('/:id/send', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  // dev preview mode: "reprint" sends every line again as a new bon without touching what the kitchen is recorded as having
  const reprint = req.body?.reprint === true && (await getMode()) !== 'off';
  const hold: string[] = Array.isArray(req.body?.hold) ? req.body.hold.map(cleanCourse).filter(Boolean) : [];
  if (hold.length && !reprint) {
    const [[o]]: any = await pool.execute('SELECT o.table_id AS tableId, b.courses_enabled AS ce FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ?', [req.params.id]);
    if (o?.tableId && o.ce) await pool.query('UPDATE order_items SET held = 1 WHERE order_id = ? AND is_voided = 0 AND sent_to_kitchen = 0 AND course IN (?)', [req.params.id, hold]);
  }
  const tickets = await sendLines(req, { reprint });
  return res.json({ success: true, tickets });
});

// POST /api/orders/:id/fire { course: 'main' | … | 'all' } — release held courses: their dishes go to the kitchen now (bon headed FIRE)
router.post('/:id/fire', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const course = req.body?.course === 'all' ? null : cleanCourse(req.body?.course);
  if (req.body?.course !== 'all' && !course) return res.status(400).json({ code: 'BAD_COURSE' });
  const [held]: any = await pool.execute(`SELECT id FROM order_items WHERE order_id = ? AND is_voided = 0 AND held = 1${course ? ' AND course = ?' : ''}`, course ? [req.params.id, course] : [req.params.id]);
  if (!held.length) return res.json({ success: true, tickets: 0 });
  const ids = held.map((h: any) => h.id);
  await pool.query('UPDATE order_items SET held = 0, fired_at = NOW() WHERE id IN (?)', [ids]);
  const tickets = await sendLines(req, { reprint: false, only: ids, fired: true });
  return res.json({ success: true, tickets });
});

// POST /api/orders/:id/bill { terminalId?, lang? } — prints the bill of an open order on this device's receipt printer (nothing is issued)
router.post('/:id/bill', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  if (!(await isOpenOrder(req.params.id, branchId))) return res.status(409).json(CLOSED);
  const terminalId = Number(req.body?.terminalId) > 0 ? Number(req.body.terminalId) : null;
  const pid = await resolvePrinter(branchId, 'invoice_receipt', terminalId);
  if (!pid) return res.status(400).json({ code: 'NO_PRINTER' });
  const base = ((await loadMsgSettings(branchId)).publicUrl || process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  try {
    await printBill(Number(req.params.id), branchId, pid, billLang(req.body?.lang), base ? `${base}/pay/${payToken(Number(req.params.id))}` : null);
    await printOrderSlips(Number(req.params.id), branchId, pid, req.body?.lang);   // a reprinted bill of a paid order goes out with its credit slip(s)
    const [[pn]]: any = await pool.execute('SELECT name FROM printers WHERE id = ?', [pid]);
    return res.json({ success: true, printer: pn?.name ?? null });
  } catch (e: any) { return res.status(502).json({ code: 'PRINT_FAILED', error: String(e.message || e) }); }
});

// PUT /api/orders/:id/items/:itemId/course { course: key | null } — change the course of one line (before it is sent / while held)
router.put('/:id/items/:itemId/course', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const course = cleanCourse(req.body?.course);
  const [r]: any = await pool.execute('UPDATE order_items SET course = ?, held = IF(? IS NULL, 0, held) WHERE id = ? AND order_id = ? AND is_voided = 0 AND sent_to_kitchen = 0', [course, course, req.params.itemId, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Item not found or already sent' });
  return res.json({ success: true });
});

/** Works out { type, value, label } of a discount request: a ready-made preset, or (managers only) a typed one. */
async function resolveDiscount(req: AuthRequest): Promise<{ type: string; value: number; label: string } | { status: number; code: string }> {
  const isManager = ['admin', 'manager'].includes(req.user!.role);
  let type: string, value: number, label: string | null = null;
  if (req.body?.presetId) {
    const [pr]: any = await pool.execute('SELECT * FROM discount_presets WHERE id = ? AND branch_id = ? AND is_active = 1', [req.body.presetId, req.user!.branchId]);
    if (!pr.length) return { status: 404, code: 'NO_PRESET' };
    if (pr[0].requires_manager && !isManager) return { status: 403, code: 'MANAGER_REQUIRED' };
    type = pr[0].type; value = Number(pr[0].value); label = pr[0].name_primary;
  } else {
    if (!isManager) return { status: 403, code: 'MANAGER_REQUIRED' };
    type = req.body?.type; value = Number(req.body?.value);
    label = req.body?.label ? String(req.body.label).slice(0, 100) : null;
  }
  if (!['percent', 'fixed'].includes(type) || !(value > 0) || (type === 'percent' && value > 100)) return { status: 400, code: 'BAD_DISCOUNT' };
  return { type, value: round2(value), label: label ?? (type === 'percent' ? `${round2(value)}%` : `₪${round2(value)}`) };
}

// POST /api/orders/:id/items/:itemId/discount { presetId } | { type, value } — discount on one dish (the whole line); same rules as the order discount
router.post('/:id/items/:itemId/discount', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const d = await resolveDiscount(req);
  if ('code' in d) return res.status(d.status).json({ code: d.code });
  { const [ln]: any = await pool.execute('SELECT total_price AS t FROM order_items WHERE id = ? AND order_id = ? AND is_voided = 0', [req.params.itemId, req.params.id]); if (ln.length && Number(ln[0].t) <= 0) return res.status(400).json({ code: 'NO_DISCOUNT_ON_DEDUCTION' }); }
  const [r]: any = await pool.execute('UPDATE order_items SET discount_type = ?, discount_value = ?, discount_label = ? WHERE id = ? AND order_id = ? AND is_voided = 0', [d.type, d.value, d.label, req.params.itemId, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Item not found' });
  await recalcOrder(req.params.id);
  return res.json({ success: true });
});

// DELETE /api/orders/:id/items/:itemId/discount
router.delete('/:id/items/:itemId/discount', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  await pool.execute('UPDATE order_items SET discount_type = NULL, discount_value = NULL, discount_label = NULL, discount_amount = 0 WHERE id = ? AND order_id = ?', [req.params.itemId, req.params.id]);
  await recalcOrder(req.params.id);
  return res.json({ success: true });
});

// POST /api/orders/:id/discount { presetId } | { type: 'percent'|'fixed', value, label? } — one discount on the whole order (replaces the previous one).
// Managers/admins may type any discount; other staff may only use a preset that does not require a manager.
router.post('/:id/discount', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  if (!(await isOpenOrder(req.params.id, branchId))) return res.status(409).json(CLOSED);
  const d = await resolveDiscount(req);
  if ('code' in d) return res.status(d.status).json({ code: d.code });
  const { type, value, label } = d;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM order_discounts WHERE order_id = ?', [req.params.id]);
    await conn.execute('INSERT INTO order_discounts (order_id, type, value, label, applied_by) VALUES (?, ?, ?, ?, ?)',
      [req.params.id, type, value, label, req.user!.employeeId]);
    await conn.commit();
  } catch (e) { await conn.rollback(); console.error('Discount failed:', e); return res.status(500).json({ error: 'Discount failed' }); }
  finally { conn.release(); }
  await recalcOrder(req.params.id);
  return res.json({ success: true });
});

// DELETE /api/orders/:id/discount — remove the order discount (managers, or whoever applied it)
router.delete('/:id/discount', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await isOpenOrder(req.params.id, req.user!.branchId))) return res.status(409).json(CLOSED);
  const isManager = ['admin', 'manager'].includes(req.user!.role);
  await pool.execute(`DELETE FROM order_discounts WHERE order_id = ? ${isManager ? '' : 'AND applied_by = ?'}`, isManager ? [req.params.id] : [req.params.id, req.user!.employeeId]);
  await recalcOrder(req.params.id);
  return res.json({ success: true });
});

// POST /api/orders/:id/pay
router.post('/:id/pay', authenticate, async (req: AuthRequest, res: Response) => {
  const { payments } = req.body; // [{ method, amount, reference }]
  if (!Array.isArray(payments) || !payments.length) {
    return res.status(400).json({ error: 'No payments given' });
  }

  const branchId = req.user!.branchId;
  await stopSessionsForOrder(branchId, req.params.id, true);     // a snooker table still running is stopped and billed first
  // Sale on account (הקפה): the whole bill, one customer, no tip
  const tab = payments.find((p: any) => p?.method === 'tab_client');
  if (tab && (payments.length !== 1 || !Number.isInteger(Number(tab.customerId)) || Number(tab.tip || 0) > 0)) return res.status(400).json({ code: 'TAB_FULL_ONLY', error: 'A sale on account must be the whole bill, for one customer, without a tip' });
  const isMgr = ['admin', 'manager'].includes(req.user!.role);
  const overLimitOk = !!tab && ((isMgr && req.body?.overrideCredit === true) || await managerPinOk(branchId, req.body?.managerPin));
  if (tab) {   // a delivery-note customer's note carries the exact total; the rounding happens on the invoice
    const [[cm]]: any = await pool.execute('SELECT doc_mode AS m FROM tab_clients WHERE id = ? AND branch_id = ?', [Number(tab.customerId), branchId]);
    if (cm?.m !== 'invoice') await recalcOrder(req.params.id, true);
  }
  const conn = await pool.getConnection();
  let chargeId = 0;
  try {
    await conn.beginTransaction();

    // Shared lock on the branch row: an end-of-day Z (which takes it exclusively)
    // can never run half-way through a payment.
    await conn.execute('SELECT id FROM branches WHERE id = ? LOCK IN SHARE MODE', [branchId]);

    const [orders]: any = await conn.execute(
      'SELECT id, total, status FROM orders WHERE id = ? AND branch_id = ? FOR UPDATE',
      [req.params.id, branchId]
    );
    if (!orders.length || !['open', 'sent'].includes(orders[0].status)) {
      await conn.rollback();
      return res.status(409).json(CLOSED);
    }

    const total = Number(orders[0].total);
    if (!(total > 0)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Nothing to pay' });
    }

    if (tab) tab.amount = total;   // charged exactly what the order is (the client's figure may still carry the rounding)
    // one approved card payment: the card was charged what the till showed (+ tip). If the till's order total differs from the stored one by a rounding, the card amount rules:
    // the payment is recorded at the order total and the rest of what was charged is the tip, so a charged card always closes the order.
    if (payments.length === 1 && payments[0].method === 'credit_card' && payments[0].cardTxnId) {
      const p0 = payments[0];
      const [[cp0]]: any = await conn.execute("SELECT amount, status, payment_id AS paymentId FROM card_payments WHERE id = ? AND order_id = ? AND branch_id = ?", [Number(p0.cardTxnId), req.params.id, branchId]);
      if (cp0 && cp0.status === 'approved' && !cp0.paymentId) {
        const charged = round2(Number(cp0.amount)), sent = round2(Number(p0.amount) + (Number(p0.tip) || 0));
        if (Math.abs(charged - sent) <= 0.009 && Math.abs(Number(p0.amount) - total) <= 1 && charged >= total) { p0.amount = total; p0.tip = round2(charged - total); }
        else if (Math.abs(charged - total) <= 0.009) { p0.amount = total; p0.tip = 0; }
      }
    }
    let paid = 0, tips = 0;
    for (const p of payments) {
      const amount = Number(p.amount);
      const tip = p.tip === undefined || p.tip === null || p.tip === '' ? 0 : Number(p.tip);
      if (!Number.isFinite(tip) || tip < 0 || tip > total) { await conn.rollback(); return res.status(400).json({ error: 'Invalid tip' }); }
      tips += tip;
      if (!PAYMENT_METHODS.includes(p.method) || !(amount > 0)) {
        await conn.rollback();
        return res.status(400).json({ error: 'Invalid payment' });
      }
      paid += amount;
    }
    if (Math.abs(paid - total) > 0.009) {
      await conn.rollback();
      console.warn('pay: payments do not add up', JSON.stringify({ order: req.params.id, total, paid, payments: payments.map((p: any) => ({ m: p.method, a: p.amount, t: p.tip })) }));
      return res.status(400).json({ error: 'Payments must add up to the order total', total });
    }

    if (tab) {
      const cc = await creditCheck(conn, branchId, Number(tab.customerId), round2(Number(tab.amount)));
      if (!cc.ok && !(cc.code === 'CREDIT_LIMIT' && overLimitOk)) {
        await conn.rollback();
        return res.status(409).json({ code: cc.code, balance: (cc as any).balance, limit: (cc as any).limit });
      }
    }
    // a card payment made through a terminal must really be approved, for this order and for this amount (the client cannot invent one)
    for (const p of payments) {
      if (p.method !== 'credit_card' || !p.cardTxnId) continue;
      const [[cp]]: any = await conn.execute("SELECT id, amount, status, payment_id AS paymentId FROM card_payments WHERE id = ? AND order_id = ? AND branch_id = ?", [Number(p.cardTxnId), req.params.id, branchId]);
      if (!cp || cp.status !== 'approved' || cp.paymentId || Math.abs(Number(cp.amount) - (Number(p.amount) + (Number(p.tip) || 0))) > 0.009) { await conn.rollback(); return res.status(409).json({ code: 'CARD_NOT_APPROVED', error: 'The card payment is not approved for this amount' }); }
    }
    for (const p of payments) {
      const [pr]: any = await conn.execute(
        `INSERT INTO payments (order_id, method, amount, tip, reference, processed_by, customer_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [req.params.id, p.method, round2(Number(p.amount)), round2(Number(p.tip) || 0), p.reference || null, req.user!.employeeId, p.method === 'tab_client' ? Number(p.customerId) : null]
      );
      if (p.method === 'credit_card' && p.cardTxnId) await conn.execute('UPDATE card_payments SET payment_id = ? WHERE id = ?', [pr.insertId, Number(p.cardTxnId)]);
    }
    if (tab) chargeId = await chargeOnAccount(conn, { branchId, customerId: Number(tab.customerId), orderId: Number(req.params.id), amount: Number(tab.amount), employeeId: req.user!.employeeId });
    await conn.execute(`UPDATE orders SET status = 'paid', closed_at = NOW(), tip_total = ? WHERE id = ?`, [round2(tips), req.params.id]);
    await conn.commit();
    void recordSale(Number(req.params.id));        // back-office stock and profit (a no-op when the module is off; never fails the payment)
    const lang = docLang(req.body?.lang), terminalId = Number(req.body?.terminalId) || null;
    const documents = tab
      ? [await issueTabDocument({ branchId, customerId: Number(tab.customerId), orderId: Number(req.params.id), chargeId, lang, terminalId, employeeId: req.user!.employeeId })].filter(Boolean)
      : await autoDocuments(branchId, Number(req.params.id), lang, terminalId, req.user!.employeeId);
    // lines the kitchen / stations never got (paid before "send"): their bons are printed now, so nothing that was sold is missing from the kitchen
    try { const n = await sendLines(req, { reprint: false }); if (n) console.log(`pay: ${n} kitchen bon(s) printed for order ${req.params.id}`); } catch (e: any) { console.error('pay: kitchen bons failed', e?.message || e); }
    return res.json({ success: true, documents });
  } catch (err) {
    await conn.rollback();
    console.error('Payment failed:', err);
    return res.status(500).json({ error: 'Payment failed' });
  } finally {
    conn.release();
  }
});

/**
 * Recalculate order totals. Prices include VAT: VAT is extracted per item using that
 * item's own rate, then scaled down by any order-level discount.
 */
type Snap = { optionId?: number | null; namePrimary: string; nameSecondary: string | null; nameAr: string | null; nameRu: string | null; extraPrice: number; slices?: number[] | null; sliceTotal?: number | null }[];
/** Current add-ons of an order line as a small JSON-able list (what the kitchen compares against). */
async function currentChoices(orderItemId: number): Promise<Snap> {
  const [rows]: any = await pool.execute(
    `SELECT oic.choice_id AS optionId, oic.name_primary AS namePrimary, co.name_secondary AS nameSecondary, co.name_ar AS nameAr, co.name_ru AS nameRu, oic.extra_price AS extraPrice, oic.slices AS slices, oic.slice_total AS sliceTotal
       FROM order_item_choices oic LEFT JOIN choice_options co ON co.id = oic.choice_id WHERE oic.order_item_id = ? ORDER BY oic.id`, [orderItemId]);
  return rows.map((r: any) => ({ ...r, extraPrice: Number(r.extraPrice), slices: parseSlices(r.slices), sliceTotal: r.sliceTotal == null ? null : Number(r.sliceTotal) }));
}
const snapKey = (x: Snap[number]) => x.namePrimary + (x.slices && x.sliceTotal && x.slices.length < x.sliceTotal ? '@' + x.slices.join(',') : '');
const sameSnap = (a: Snap, b: Snap) => JSON.stringify(a.map(snapKey).sort()) === JSON.stringify(b.map(snapKey).sort());


/** Marks a sent line as changed when its quantity or add-ons differ from what the kitchen was last told. */
async function refreshDirty(orderItemId: number) {
  const [[l]]: any = await pool.execute('SELECT quantity, sent_to_kitchen AS sent, kitchen_qty AS kq, kitchen_choices AS kc FROM order_items WHERE id = ?', [orderItemId]);
  if (!l || !l.sent) return;
  const changed = (l.kq != null && Number(l.kq) !== Number(l.quantity)) || (l.kc != null && !sameSnap(JSON.parse(l.kc), await currentChoices(orderItemId)));
  await pool.execute('UPDATE order_items SET kitchen_dirty = ? WHERE id = ?', [changed ? 1 : 0, orderItemId]);
}

type Pick = { choiceId: number; slices?: number[] };
const toPicks = (v: any): Pick[] => (Array.isArray(v) ? v : []).map((c: any) => ({ choiceId: Number(c?.choiceId ?? c), slices: Array.isArray(c?.slices) ? c.slices.map(Number) : undefined })).filter((p: Pick) => Number.isInteger(p.choiceId));

/** Checks the picked add-ons against the item's option groups (mandatory / max-allowed) and returns the valid option rows.
 *  On a pizza each add-on also says which slices it covers; its price follows the pizza's pricing mode (the server works it out, never the client). */
async function pickOptions(menuItemId: number, picks: Pick[]): Promise<{ options: any[] } | { error: { code: string; groupId: number } }> {
  const [groups]: any = await pool.execute(
    `SELECT cg.id, cg.is_mandatory AS mandatory, cg.max_allowed AS maxAllowed
       FROM item_choice_groups ig JOIN choice_groups cg ON cg.id = ig.group_id WHERE ig.item_id = ? AND cg.is_active = 1`, [menuItemId]);
  const ids = [...new Set(picks.map((p) => p.choiceId))];
  const options: any[] = [];
  if (ids.length) {
    const [rows]: any = await pool.query(
      `SELECT co.id, co.group_id AS groupId, co.name_primary, co.extra_price, co.price_half AS priceHalf, co.price_quarter AS priceQuarter FROM choice_options co
        JOIN item_choice_groups ig ON ig.group_id = co.group_id AND ig.item_id = ? WHERE co.id IN (?) AND co.is_active = 1`, [menuItemId, ids]);
    const [[pz]]: any = await pool.execute('SELECT is_pizza AS isPizza, pizza_slices AS slices, pizza_pricing AS pricing FROM menu_items WHERE id = ?', [menuItemId]);
    const n = pz?.isPizza ? Math.max(2, Number(pz.slices) || 8) : 0;
    for (const o of rows) {
      if (!n) { options.push(o); continue; }
      // every pick of this add-on adds its slices; the add-on is one line covering the union
      const set = new Set<number>(); for (const p of picks.filter((x) => x.choiceId === o.id)) for (const i of normalizeSlices(p.slices, n)) set.add(i);
      const slices = [...set].sort((a, b) => a - b);
      options.push({ ...o, slices: slices.join(','), slice_total: n,
        extra_price: sliceFee(pz.pricing || 'proportional', Number(o.extra_price), o.priceHalf == null ? null : Number(o.priceHalf), o.priceQuarter == null ? null : Number(o.priceQuarter), n, slices.length) });
    }
  }
  for (const g of groups) {
    const n = options.filter((o) => o.groupId === g.id).length;
    if (g.mandatory && n === 0) return { error: { code: 'CHOICE_REQUIRED', groupId: g.id } };
    if (g.maxAllowed > 0 && n > g.maxAllowed) return { error: { code: 'CHOICE_TOO_MANY', groupId: g.id } };
  }
  return { options };
}
const insertChoice = (orderItemId: number, o: any) => pool.execute(
  'INSERT INTO order_item_choices (order_item_id, choice_id, name_primary, extra_price, slices, slice_total) VALUES (?, ?, ?, ?, ?, ?)',
  [orderItemId, o.id, o.name_primary, o.extra_price, o.slices ?? null, o.slice_total ?? null]);

export const recalcOrderTotals = (orderId: string | number) => recalcOrder(orderId);
/** Sends the unsent lines of an order to the kitchen/stations without a signed-in request (orders that arrive from outside). */
export const sendOrderToKitchen = (orderId: number, branchId: number, employeeId: number, lang?: string) =>
  sendLines({ user: { branchId, employeeId }, params: { id: String(orderId) }, body: { lang } } as any, { reprint: false });
/** `exact`: no bill rounding (a sale on account to a delivery-note customer is rounded later, on his invoice). */
async function recalcOrder(orderId: string | number, exactOnly = false) {
  const [lines]: any = await pool.execute(
    `SELECT oi.id, oi.total_price + COALESCE(ex.extras, 0) * oi.quantity AS gross, COALESCE(oi.vat_rate, mi.vat_rate, 0) AS rate, oi.discount_type AS dtype, oi.discount_value AS dvalue
     FROM order_items oi
     LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
     LEFT JOIN (SELECT order_item_id, SUM(extra_price) AS extras
                FROM order_item_choices GROUP BY order_item_id) ex ON ex.order_item_id = oi.id
     WHERE oi.order_id = ? AND oi.is_voided = 0`,
    [orderId]
  );
  // 1) discount on single dishes (percent of the line, or an amount off the whole line)
  let subtotal = 0, lineDisc = 0, vatIncluded = 0;
  for (const l of lines) {
    const gross = round2(Number(l.gross));
    let d = l.dtype === 'percent' ? gross * Number(l.dvalue) / 100 : l.dtype === 'fixed' ? Number(l.dvalue) : 0;
    d = gross > 0 ? round2(Math.min(Math.max(d, 0), gross)) : 0;      // no discount on a deduction
    await pool.execute('UPDATE order_items SET discount_amount = ? WHERE id = ? AND discount_amount <> ?', [d, l.id, d]);
    subtotal += gross; lineDisc += d;
    vatIncluded += (gross - d) * Number(l.rate) / (100 + Number(l.rate));
  }
  subtotal = round2(subtotal); lineDisc = round2(lineDisc);
  const base = round2(subtotal - lineDisc);

  // 2) discount on the whole order, taken from what is left after the dish discounts
  const [discs]: any = await pool.execute(
    'SELECT type, value FROM order_discounts WHERE order_id = ?', [orderId]
  );
  let orderDisc = 0;
  for (const d of discs) {
    // 'percent' is a percentage of the amount after dish discounts; 'fixed' and 'preset' are amounts
    orderDisc += d.type === 'percent' ? base * Number(d.value) / 100 : Number(d.value);
  }
  orderDisc = round2(Math.min(orderDisc, base));

  const discount = round2(lineDisc + orderDisc);
  const exact = round2(subtotal - discount);
  // 3) round the bill to the branch's step (0.10 / 0.50 / 1.00), to the nearest value
  const [[br]]: any = await pool.execute('SELECT b.rounding_step AS step FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ?', [orderId]);
  const step = !exactOnly && Number(br?.step) > 0.011 ? Number(br.step) : 0;
  const total = step && exact > 0 ? round2(Math.round(exact / step + 1e-9) * step) : exact;
  const rounding = round2(total - exact);
  const vat = base > 0 ? round2(vatIncluded * (total / base)) : 0;

  await pool.execute(
    `UPDATE orders SET subtotal = ?, line_discount_total = ?, discount_total = ?, rounding_total = ?, vat_total = ?, total = ? WHERE id = ?`,
    [subtotal, lineDisc, discount, rounding, vat, total, orderId]
  );
}


// POST /api/orders/:id/cancel — manager/admin cancels an unpaid open order (e.g. one blocking a Z)
// PATCH /api/orders/:id/info { waiterId?, guestCount? } — change the waiter / number of guests of an open table order
router.patch('/:id/info', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const [o]: any = await pool.execute("SELECT id FROM orders WHERE id = ? AND branch_id = ? AND status IN ('open','sent')", [req.params.id, branchId]);
  if (!o.length) return res.status(404).json({ code: 'NOT_FOUND' });
  if (req.body?.waiterId) {
    const [w]: any = await pool.execute("SELECT id FROM employees WHERE id = ? AND branch_id = ? AND is_active = 1 AND role IN ('waiter','cashier','manager','admin')", [Number(req.body.waiterId), branchId]);
    if (!w.length) return res.status(400).json({ code: 'BAD_WAITER' });
    await pool.execute('UPDATE orders SET employee_id = ? WHERE id = ?', [w[0].id, req.params.id]);
  }
  if (req.body?.guestCount !== undefined) await pool.execute('UPDATE orders SET guest_count = ? WHERE id = ?', [Math.min(99, Math.max(1, Math.round(Number(req.body.guestCount)) || 1)), req.params.id]);
  return res.json({ success: true });
});

// POST /api/orders/:id/discard-empty — a table was opened and nothing was ordered: the order is removed and the table is free again (any signed-in user)
router.post('/:id/discard-empty', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const [o]: any = await pool.execute("SELECT id FROM orders WHERE id = ? AND branch_id = ? AND status IN ('open','sent')", [req.params.id, branchId]);
  if (!o.length) return res.json({ discarded: false });
  const [[c]]: any = await pool.execute(
    `SELECT (SELECT COUNT(*) FROM order_items WHERE order_id = ?) AS items, (SELECT COUNT(*) FROM table_sessions WHERE order_id = ?) AS sessions,
            (SELECT COUNT(*) FROM payments WHERE order_id = ?) AS pays, (SELECT COUNT(*) FROM kitchen_tickets WHERE order_id = ?) AS bons`, [req.params.id, req.params.id, req.params.id, req.params.id]);
  if (Number(c.items) || Number(c.sessions) || Number(c.pays) || Number(c.bons)) return res.json({ discarded: false });
  await pool.execute('DELETE FROM order_discounts WHERE order_id = ?', [req.params.id]);
  await pool.execute('DELETE FROM orders WHERE id = ?', [req.params.id]);
  return res.json({ discarded: true });
});

router.post('/:id/cancel', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  await stopSessionsForOrder(branchId, req.params.id, false);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM branches WHERE id = ? LOCK IN SHARE MODE', [branchId]);
    const [r]: any = await conn.execute(
      `UPDATE orders SET status = 'cancelled', closed_at = NOW()
       WHERE id = ? AND branch_id = ? AND status IN ('open','sent')`,
      [req.params.id, branchId]
    );
    if (!r.affectedRows) { await conn.rollback(); return res.status(409).json(CLOSED); }
    await conn.commit();
    return res.json({ success: true });
  } catch (e) {
    await conn.rollback();
    console.error(e);
    return res.status(500).json({ error: 'Cancel failed' });
  } finally {
    conn.release();
  }
});

// ── helpers for gifts / compensations (routes/comp.ts) ──
/** A deduction line ("🎁 reason", negative amount) on an open order. */
export async function compAddDeduction(orderId: number, branchId: number, amount: number, name: string, note: string | null) {
  const vat = await vatRateAt(branchId);
  await pool.execute(`INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, notes, vat_rate, sent_to_kitchen) VALUES (?, NULL, ?, 1, ?, ?, ?, ?, 1)`, [orderId, name.slice(0, 100), -round2(amount), -round2(amount), note, vat]);
  await recalcOrder(orderId);
}
/** One dish of the order becomes free (a 100% line discount carrying the reason). */
export async function compFreeLine(orderId: number, itemId: number, label: string) {
  await pool.execute("UPDATE order_items SET discount_type = 'percent', discount_value = 100, discount_label = ? WHERE id = ? AND order_id = ? AND is_voided = 0", [label.slice(0, 100), itemId, orderId]);
  await recalcOrder(orderId);
}
/** A free dish added to the order (it goes to the kitchen like any other). */
export async function compAddFreeDish(orderId: number, branchId: number, menuItemId: number, label: string): Promise<boolean> {
  const [[m]]: any = await pool.execute('SELECT mi.name_primary AS n, mi.vat_share AS vs FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mi.id = ? AND mg.branch_id = ?', [menuItemId, branchId]);
  if (!m) return false;
  await pool.execute(`INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, notes, vat_rate, sent_to_kitchen) VALUES (?, ?, ?, 1, 0, 0, ?, ?, 0)`,
    [orderId, menuItemId, String(m.n).slice(0, 100), label.slice(0, 100), effectiveRate(await vatRateAt(branchId), Number(m.vs))]);
  await recalcOrder(orderId);
  return true;
}

export default router;
