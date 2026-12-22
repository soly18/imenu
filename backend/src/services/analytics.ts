import type { Pool } from 'mysql2/promise';

/** Management reports over a date range. "Sales" = paid orders, dated by the moment they were closed. */
export const REPORTS = ['summary', 'items', 'employees', 'hours', 'weekdays', 'days', 'exceptions', 'tips', 'payments', 'accounting'] as const;
export type ReportId = typeof REPORTS[number];

const n = (v: any) => Math.round((Number(v) || 0) * 100) / 100;
const addDays = (d: string, k: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
const span = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;

const PAID = `o.branch_id = ? AND o.status = 'paid' AND o.closed_at >= ? AND o.closed_at < ?`;
const EXTRAS = `LEFT JOIN (SELECT order_item_id, SUM(extra_price) AS extras FROM order_item_choices GROUP BY order_item_id) ex ON ex.order_item_id = oi.id`;
const GROSS = `(oi.total_price + COALESCE(ex.extras, 0) * oi.quantity)`;
const METHODS = ['cash', 'credit_card', 'cheque', 'voucher', 'tab_client', 'member_points', 'gift_card'];

async function totals(db: Pool, b: number, from: string, to: string) {
  const [[r]]: any = await db.execute(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(o.guest_count), 0) AS guests, COALESCE(SUM(o.subtotal), 0) AS gross,
            COALESCE(SUM(o.line_discount_total), 0) AS lineDiscounts, COALESCE(SUM(o.discount_total), 0) AS discounts,
            COALESCE(SUM(o.total), 0) AS net, COALESCE(SUM(o.vat_total), 0) AS vat, COALESCE(SUM(o.tip_total), 0) AS tips
     FROM orders o WHERE ${PAID}`, [b, from, addDays(to, 1)]);
  const orders = Number(r.orders);
  return { orders, guests: Number(r.guests), gross: n(r.gross), lineDiscounts: n(r.lineDiscounts), discounts: n(r.discounts), net: n(r.net), vat: n(r.vat), tips: n(r.tips),
    avgCheck: orders ? n(Number(r.net) / orders) : 0, avgPerGuest: Number(r.guests) ? n(Number(r.net) / Number(r.guests)) : 0 };
}

export async function buildAnalytics(db: Pool, b: number, report: ReportId, from: string, to: string): Promise<any> {
  const p = [b, from, addDays(to, 1)];
  const meta = { report, from, to, days: span(from, to) };

  if (report === 'summary') {
    const cur = await totals(db, b, from, to);
    const len = span(from, to), pTo = addDays(from, -1), pFrom = addDays(pTo, -(len - 1));
    const prev = await totals(db, b, pFrom, pTo);
    const [types]: any = await db.execute(`SELECT o.order_type AS type, COUNT(*) AS orders, COALESCE(SUM(o.total), 0) AS net FROM orders o WHERE ${PAID} GROUP BY o.order_type ORDER BY net DESC`, p);
    const [[v]]: any = await db.execute(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(${GROSS}), 0) AS amount FROM order_items oi JOIN orders o ON o.id = oi.order_id ${EXTRAS}
       WHERE o.branch_id = ? AND oi.is_voided = 1 AND oi.voided_at >= ? AND oi.voided_at < ?`, p);
    const [[c]]: any = await db.execute(`SELECT COUNT(*) AS cnt, COALESCE(SUM(o.subtotal), 0) AS amount FROM orders o WHERE o.branch_id = ? AND o.status IN ('cancelled','void') AND o.closed_at >= ? AND o.closed_at < ?`, p);
    return { ...meta, current: cur, previous: { ...prev, from: pFrom, to: pTo },
      byType: types.map((t: any) => ({ type: t.type, orders: Number(t.orders), net: n(t.net) })),
      voidedItems: { count: Number(v.cnt), amount: n(v.amount) }, cancelledOrders: { count: Number(c.cnt), amount: n(c.amount) } };
  }

  if (report === 'items') {
    const [rows]: any = await db.execute(
      `SELECT oi.menu_item_id AS itemId, MAX(oi.name_primary) AS name, MAX(oi.name_secondary) AS nameSecondary, mg.id AS groupId,
              COALESCE(MAX(mg.name_primary), '—') AS groupName, COALESCE(MAX(mg.name_secondary), '') AS groupSecondary,
              SUM(oi.quantity) AS qty, COUNT(DISTINCT oi.order_id) AS orders, SUM(${GROSS}) AS gross, SUM(oi.discount_amount) AS discount
       FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id LEFT JOIN menu_groups mg ON mg.id = mi.group_id ${EXTRAS}
       WHERE ${PAID} AND oi.is_voided = 0 GROUP BY oi.menu_item_id, mg.id`, p);
    const items = rows.map((r: any) => ({ itemId: r.itemId, name: r.name, nameSecondary: r.nameSecondary, groupId: r.groupId, groupName: r.groupName, groupSecondary: r.groupSecondary,
      qty: Number(r.qty), orders: Number(r.orders), gross: n(r.gross), discount: n(r.discount), net: n(Number(r.gross) - Number(r.discount)) }));
    const total = items.reduce((a: number, i: any) => a + i.net, 0) || 1;
    items.forEach((i: any) => { i.share = Math.round(i.net / total * 1000) / 10; });
    items.sort((a: any, b2: any) => b2.net - a.net);
    const gm = new Map<string, any>();
    for (const i of items) { const k = String(i.groupId ?? 0); const g = gm.get(k) || { groupId: i.groupId, name: i.groupName, nameSecondary: i.groupSecondary, qty: 0, net: 0, items: 0 }; g.qty += i.qty; g.net = n(g.net + i.net); g.items += 1; gm.set(k, g); }
    const groups = [...gm.values()].map((g) => ({ ...g, share: Math.round(g.net / total * 1000) / 10 })).sort((a, b2) => b2.net - a.net);
    // menu analysis: the items on the menu that sold nothing in the period
    const [dead]: any = await db.execute(
      `SELECT mi.id AS itemId, mi.name_primary AS name, mi.name_secondary AS nameSecondary, mg.name_primary AS groupName
       FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id
       WHERE mg.branch_id = ? AND mi.is_active = 1 AND mi.id NOT IN (
         SELECT oi.menu_item_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE ${PAID} AND oi.is_voided = 0)
       ORDER BY mg.sort_order, mi.sort_order LIMIT 300`, [b, ...p]);
    return { ...meta, total: n(total), items, groups, unsold: dead };
  }

  if (report === 'employees') {
    const [rows]: any = await db.execute(
      `SELECT e.id AS employeeId, CONCAT(e.first_name, ' ', e.last_name) AS name, e.role AS role, COUNT(*) AS orders, COALESCE(SUM(o.guest_count), 0) AS guests,
              SUM(o.total) AS net, SUM(o.tip_total) AS tips, SUM(o.discount_total + o.line_discount_total) AS discounts
       FROM orders o JOIN employees e ON e.id = o.employee_id WHERE ${PAID} GROUP BY e.id, e.first_name, e.last_name, e.role ORDER BY net DESC`, p);
    const [vr]: any = await db.execute(
      `SELECT oi.void_by AS employeeId, COUNT(*) AS cnt, SUM(${GROSS}) AS amount FROM order_items oi JOIN orders o ON o.id = oi.order_id ${EXTRAS}
       WHERE o.branch_id = ? AND oi.is_voided = 1 AND oi.voided_at >= ? AND oi.voided_at < ? GROUP BY oi.void_by`, p);
    const vm = new Map(vr.map((x: any) => [x.employeeId, x]));
    return { ...meta, rows: rows.map((r: any) => { const v: any = vm.get(r.employeeId); const orders = Number(r.orders);
      return { employeeId: r.employeeId, name: r.name, role: r.role, orders, guests: Number(r.guests), net: n(r.net), avgCheck: orders ? n(Number(r.net) / orders) : 0, tips: n(r.tips), discounts: n(r.discounts), voids: v ? Number(v.cnt) : 0, voidAmount: v ? n(v.amount) : 0 }; }) };
  }

  if (report === 'hours') {
    const [rows]: any = await db.execute(`SELECT HOUR(o.closed_at) AS h, COUNT(*) AS orders, SUM(o.total) AS net FROM orders o WHERE ${PAID} GROUP BY HOUR(o.closed_at)`, p);
    const m = new Map(rows.map((r: any) => [Number(r.h), r]));
    return { ...meta, rows: Array.from({ length: 24 }, (_, h) => { const r: any = m.get(h); return { hour: h, orders: r ? Number(r.orders) : 0, net: r ? n(r.net) : 0 }; }) };
  }

  if (report === 'weekdays') {
    const [rows]: any = await db.execute(`SELECT DAYOFWEEK(o.closed_at) AS d, COUNT(*) AS orders, SUM(o.total) AS net, COUNT(DISTINCT DATE(o.closed_at)) AS days FROM orders o WHERE ${PAID} GROUP BY DAYOFWEEK(o.closed_at)`, p);
    const m = new Map(rows.map((r: any) => [Number(r.d), r]));
    return { ...meta, rows: Array.from({ length: 7 }, (_, i) => { const r: any = m.get(i + 1); const days = r ? Number(r.days) : 0;
      return { weekday: i, orders: r ? Number(r.orders) : 0, net: r ? n(r.net) : 0, days, avgPerDay: days ? n(Number(r.net) / days) : 0 }; }) };
  }

  if (report === 'days') {
    const [rows]: any = await db.execute(`SELECT DATE_FORMAT(o.closed_at, '%Y-%m-%d') AS d, COUNT(*) AS orders, SUM(o.total) AS net, SUM(o.tip_total) AS tips FROM orders o WHERE ${PAID} GROUP BY DATE(o.closed_at) ORDER BY d`, p);
    const m = new Map(rows.map((r: any) => [r.d, r])); const out = [];
    for (let i = 0; i < meta.days && i < 400; i++) { const d = addDays(from, i); const r: any = m.get(d); out.push({ date: d, orders: r ? Number(r.orders) : 0, net: r ? n(r.net) : 0, tips: r ? n(r.tips) : 0 }); }
    return { ...meta, rows: out };
  }

  if (report === 'exceptions') {
    const [voids]: any = await db.execute(
      `SELECT oi.id, oi.name_primary AS name, oi.quantity AS qty, ${GROSS} AS amount, oi.void_reason AS reason, oi.voided_at AS at, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber,
              CONCAT(e.first_name, ' ', e.last_name) AS employee
       FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN employees e ON e.id = oi.void_by ${EXTRAS}
       WHERE o.branch_id = ? AND oi.is_voided = 1 AND oi.voided_at >= ? AND oi.voided_at < ? ORDER BY oi.voided_at DESC LIMIT 500`, p);
    const [disc]: any = await db.execute(
      `SELECT od.id, COALESCE(od.label, od.type) AS label, od.type, od.value, od.applied_at AS at, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, CONCAT(e.first_name, ' ', e.last_name) AS employee,
              CASE WHEN od.type = 'percent' THEN od.value / 100 * (o.subtotal - o.line_discount_total) ELSE od.value END AS amount
       FROM order_discounts od JOIN orders o ON o.id = od.order_id LEFT JOIN employees e ON e.id = od.applied_by
       WHERE ${PAID} ORDER BY od.applied_at DESC LIMIT 500`, p);
    const [lineDisc]: any = await db.execute(
      `SELECT oi.id, COALESCE(oi.discount_label, oi.discount_type) AS label, oi.name_primary AS name, oi.discount_amount AS amount, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, o.closed_at AS at, CONCAT(e.first_name, ' ', e.last_name) AS employee
       FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN employees e ON e.id = o.employee_id
       WHERE ${PAID} AND oi.is_voided = 0 AND oi.discount_amount > 0 ORDER BY o.closed_at DESC LIMIT 500`, p);
    const [canc]: any = await db.execute(
      `SELECT o.id, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, o.subtotal AS amount, o.closed_at AS at, CONCAT(e.first_name, ' ', e.last_name) AS employee
       FROM orders o LEFT JOIN employees e ON e.id = o.employee_id WHERE o.branch_id = ? AND o.status IN ('cancelled','void') AND o.subtotal > 0 AND o.closed_at >= ? AND o.closed_at < ? ORDER BY o.closed_at DESC LIMIT 500`, p);
    const sum = (a: any[]) => n(a.reduce((x, r) => x + Number(r.amount || 0), 0));
    return { ...meta, voids: voids.map((r: any) => ({ ...r, qty: Number(r.qty), amount: n(r.amount) })), discounts: disc.map((r: any) => ({ ...r, value: n(r.value), amount: n(r.amount) })),
      itemDiscounts: lineDisc.map((r: any) => ({ ...r, amount: n(r.amount) })), cancelled: canc.map((r: any) => ({ ...r, amount: n(r.amount) })),
      totals: { voids: sum(voids), discounts: sum(disc), itemDiscounts: sum(lineDisc), cancelled: sum(canc) } };
  }

  if (report === 'tips') {
    const [byEmp]: any = await db.execute(
      `SELECT e.id AS employeeId, CONCAT(e.first_name, ' ', e.last_name) AS name, COUNT(DISTINCT o.id) AS orders, COALESCE(SUM(pm.tip), 0) AS tips,
              COALESCE(SUM(CASE WHEN pm.method = 'cash' THEN pm.tip ELSE 0 END), 0) AS cash, COALESCE(SUM(CASE WHEN pm.method = 'credit_card' THEN pm.tip ELSE 0 END), 0) AS card
       FROM payments pm JOIN orders o ON o.id = pm.order_id JOIN employees e ON e.id = o.employee_id WHERE ${PAID} GROUP BY e.id, e.first_name, e.last_name HAVING tips > 0 ORDER BY tips DESC`, p);
    const [byDay]: any = await db.execute(
      `SELECT DATE_FORMAT(o.closed_at, '%Y-%m-%d') AS d, COALESCE(SUM(pm.tip), 0) AS tips FROM payments pm JOIN orders o ON o.id = pm.order_id WHERE ${PAID} GROUP BY DATE(o.closed_at) HAVING tips > 0 ORDER BY d`, p);
    const emps = byEmp.map((r: any) => ({ employeeId: r.employeeId, name: r.name, orders: Number(r.orders), tips: n(r.tips), cash: n(r.cash), card: n(r.card) }));
    return { ...meta, employees: emps, byDay: byDay.map((r: any) => ({ date: r.d, tips: n(r.tips) })), total: n(emps.reduce((a: number, r: any) => a + r.tips, 0)) };
  }

  if (report === 'payments') {
    const [rows]: any = await db.execute(`SELECT pm.method, COUNT(*) AS cnt, SUM(pm.amount) AS amount, SUM(pm.tip) AS tips FROM payments pm JOIN orders o ON o.id = pm.order_id WHERE ${PAID} GROUP BY pm.method`, p);
    const m = new Map(rows.map((r: any) => [r.method, r]));
    const list = METHODS.filter((k) => m.has(k)).map((k) => { const r: any = m.get(k); return { method: k, count: Number(r.cnt), amount: n(r.amount), tips: n(r.tips) }; });
    const total = n(list.reduce((a, r) => a + r.amount, 0));
    return { ...meta, rows: list.map((r) => ({ ...r, share: total ? Math.round(r.amount / total * 1000) / 10 : 0 })).sort((a, b2) => b2.amount - a.amount), total, tips: n(list.reduce((a, r) => a + r.tips, 0)) };
  }

  // accounting: one line per day = sales (net, VAT) and receipts by payment method, with the Z numbers of that day
  const [days]: any = await db.execute(
    `SELECT DATE_FORMAT(o.closed_at, '%Y-%m-%d') AS d, COUNT(*) AS orders, SUM(o.subtotal) AS gross, SUM(o.discount_total + o.line_discount_total) AS discounts, SUM(o.total) AS net, SUM(o.vat_total) AS vat, SUM(o.tip_total) AS tips,
            GROUP_CONCAT(DISTINCT z.report_number ORDER BY z.report_number SEPARATOR ', ') AS z
     FROM orders o LEFT JOIN z_reports z ON z.id = o.z_report_id WHERE ${PAID} GROUP BY DATE(o.closed_at) ORDER BY d`, p);
  const [pm]: any = await db.execute(`SELECT DATE_FORMAT(o.closed_at, '%Y-%m-%d') AS d, pm.method, SUM(pm.amount) AS amount FROM payments pm JOIN orders o ON o.id = pm.order_id WHERE ${PAID} GROUP BY DATE(o.closed_at), pm.method`, p);
  const by = new Map<string, Record<string, number>>();
  for (const r of pm) { const o = by.get(r.d) || {}; o[r.method] = n(r.amount); by.set(r.d, o); }
  const rows = days.map((r: any) => ({ date: r.d, z: r.z || '', orders: Number(r.orders), gross: n(r.gross), discounts: n(r.discounts), net: n(r.net), vat: n(r.vat), tips: n(r.tips), methods: by.get(r.d) || {} }));
  const methods = METHODS.filter((k) => rows.some((r: any) => r.methods[k]));
  const sumKey = (k: string) => n(rows.reduce((a: number, r: any) => a + Number(r[k] || 0), 0));
  return { ...meta, methods, rows, totals: { orders: rows.reduce((a: number, r: any) => a + r.orders, 0), gross: sumKey('gross'), discounts: sumKey('discounts'), net: sumKey('net'), vat: sumKey('vat'), tips: sumKey('tips'),
    methods: Object.fromEntries(methods.map((k) => [k, n(rows.reduce((a: number, r: any) => a + (r.methods[k] || 0), 0))])) } };
}
