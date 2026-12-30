import { computeTipSplit } from './tipSplit';
import type { Pool, PoolConnection } from 'mysql2/promise';
import type {
  EodReport, EodDeclarationRow, EodPaymentRow, PaymentMethod,
} from '@imenu25/shared';

type Db = Pool | PoolConnection;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Payment methods a manager counts and declares at the end of the day (not tab / points). */
export const DECLARABLE_METHODS: PaymentMethod[] = [
  'cash', 'credit_card', 'cheque', 'voucher', 'gift_card',
];

export async function dbNow(db: Db): Promise<Date> {
  const [[row]]: any = await db.execute('SELECT NOW() AS now');
  return row.now;
}

/**
 * Where the current period starts: the end of the last Z report. Before the first Z it
 * starts at the first order ever opened (or now, if there are none).
 */
export async function getPeriodStart(db: Db, branchId: number): Promise<Date> {
  const [zs]: any = await db.execute(
    'SELECT period_end FROM z_reports WHERE branch_id = ? ORDER BY report_number DESC LIMIT 1',
    [branchId]
  );
  if (zs.length) return zs[0].period_end;
  const [[o]]: any = await db.execute(
    'SELECT MIN(opened_at) AS first FROM orders WHERE branch_id = ?', [branchId]
  );
  return o.first ?? (await dbNow(db));
}

// What belongs to the current period: paid orders (and voided items) that no Z report has
// claimed yet. Time is never compared, so a sale in the same second as a Z cannot be lost.
const PAID = `o.branch_id = ? AND o.status = 'paid' AND o.z_report_id IS NULL`;
const EXTRAS = `LEFT JOIN (SELECT order_item_id, SUM(extra_price) AS extras
                           FROM order_item_choices GROUP BY order_item_id) ex ON ex.order_item_id = oi.id`;
const ITEM_GROSS = `(oi.total_price + COALESCE(ex.extras, 0) * oi.quantity)`;

export interface BuildOptions {
  kind: 'X' | 'Z';
  branchId: number;
  from: Date;   // shown on the report (period start / end); not used to select data
  to: Date;
  generatedBy: string;
  generatedAt: Date;
  reportNumber?: number | null;
  autoClockedOut?: string[];
  autoCancelledOrders?: number;
}

/** A card brand as the teller / manager should read it (the terminals send it in many spellings) */
export function cardBrandName(raw: string): string {
  const k = String(raw || '').toLowerCase().replace(/[^a-z\u0590-\u05ff]/g, '');
  if (!k) return 'Unknown';
  if (/visa|ויזה/.test(k)) return 'Visa';
  if (/eurocard|יורוקארד/.test(k)) return 'Eurocard';
  if (/master|מאסטר/.test(k)) return 'Mastercard';
  if (/isra|ישראכרט/.test(k)) return 'Isracard';
  if (/^max|מקס|leumi|לאומי/.test(k)) return 'Max';
  if (/amex|american|אמריקן/.test(k)) return 'American Express';
  if (/diners|דיינרס/.test(k)) return 'Diners';
  if (/discover/.test(k)) return 'Discover';
  if (/jcb/.test(k)) return 'JCB';
  if (/unionpay|union/.test(k)) return 'UnionPay';
  return String(raw).trim().slice(0, 30);
}
export async function buildReport(db: Db, o: BuildOptions): Promise<EodReport> {
  const p = [o.branchId];

  const [[branch]]: any = await db.execute('SELECT name FROM branches WHERE id = ?', [o.branchId]);

  const [[sum]]: any = await db.execute(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(o.guest_count), 0) AS guests,
            COALESCE(SUM(o.subtotal), 0) AS gross, COALESCE(SUM(o.discount_total), 0) AS discounts,
            COALESCE(SUM(o.total), 0) AS net, COALESCE(SUM(o.rounding_total), 0) AS rounding, COALESCE(SUM(o.tip_total), 0) AS tips, COALESCE(SUM(o.vat_total), 0) AS vat
     FROM orders o WHERE ${PAID}`, p
  );

  // sales by kind of order: table / counter (POS) / delivery / take-away
  const [kinds]: any = await db.execute(
    `SELECT CASE WHEN o.order_type = 'delivery' THEN 'delivery' WHEN o.order_type = 'takeaway' THEN 'takeaway' WHEN o.table_id IS NOT NULL THEN 'table' ELSE 'pos' END AS kind,
            COUNT(*) AS orders, COALESCE(SUM(o.total), 0) AS amount
     FROM orders o WHERE ${PAID} GROUP BY kind`, p
  );

  const [pay]: any = await db.execute(
    `SELECT pm.method, COUNT(*) AS count, SUM(pm.amount) AS amount, SUM(pm.tip) AS tips
     FROM payments pm JOIN orders o ON o.id = pm.order_id
     WHERE ${PAID} GROUP BY pm.method ORDER BY amount DESC`, p
  );

  // credit cards: where the payment came from (terminal / typed by hand / not through the card system) and which card brand
  const [cards]: any = await db.execute(
    `SELECT CASE WHEN cp.id IS NULL THEN 'other' WHEN cp.provider = 'manual' THEN 'manual' ELSE 'terminal' END AS src, COALESCE(NULLIF(TRIM(cp.brand), ''), '') AS brand,
            COUNT(*) AS count, COALESCE(SUM(pm.amount), 0) AS amount
     FROM payments pm JOIN orders o ON o.id = pm.order_id LEFT JOIN card_payments cp ON cp.payment_id = pm.id
     WHERE ${PAID} AND pm.method = 'credit_card' GROUP BY src, brand`, p
  );
  const bySrc = (k: string) => { const rs = cards.filter((r: any) => r.src === k); return { count: rs.reduce((n: number, r: any) => n + Number(r.count), 0), amount: round2(rs.reduce((n: number, r: any) => n + Number(r.amount), 0)) }; };
  const brands = new Map<string, { brand: string; count: number; amount: number }>();
  for (const r of cards) { const b = cardBrandName(r.brand); const x = brands.get(b) ?? { brand: b, count: 0, amount: 0 }; x.count += Number(r.count); x.amount = round2(x.amount + Number(r.amount)); brands.set(b, x); }
  const cardBreakdown = cards.length ? { terminal: bySrc('terminal'), manual: bySrc('manual'), other: bySrc('other'), byBrand: [...brands.values()].sort((a, b) => b.amount - a.amount) } : undefined;

  // customers settling their account: money in the till (and card slips), but not sales of this period
  const [custPay]: any = await db.execute(
    `SELECT method, COUNT(*) AS count, -SUM(amount) AS amount FROM customer_ledger
      WHERE branch_id = ? AND kind = 'payment' AND method IS NOT NULL AND z_report_id IS NULL GROUP BY method`, p
  );

  const [groups]: any = await db.execute(
    `SELECT mg.id AS groupId, IF(ts.id IS NOT NULL, 'Snooker tables', COALESCE(mg.name_primary, 'General items')) AS namePrimary,
            IF(ts.id IS NOT NULL, 'שולחנות סנוקר', mg.name_secondary) AS nameSecondary,
            SUM(oi.quantity) AS quantity, SUM(${ITEM_GROSS}) AS amount
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
     LEFT JOIN menu_groups mg ON mg.id = mi.group_id
     LEFT JOIN table_sessions ts ON ts.order_item_id = oi.id      -- the "alut shulhan" line of a snooker game gets its own line in the sales by group
     ${EXTRAS}
     WHERE ${PAID} AND oi.is_voided = 0
     GROUP BY mg.id, namePrimary, nameSecondary ORDER BY amount DESC`, p
  );

  const [emps]: any = await db.execute(
    `SELECT e.id AS employeeId, CONCAT(e.first_name, ' ', e.last_name) AS name,
            COUNT(*) AS orders, SUM(o.total) AS amount, SUM(o.tip_total) AS tips
     FROM orders o JOIN employees e ON e.id = o.employee_id
     WHERE ${PAID} GROUP BY e.id, e.first_name, e.last_name ORDER BY amount DESC`, p
  );

  const [discs]: any = await db.execute(
    `SELECT COALESCE(od.label, od.type) AS label, od.type AS type, COUNT(*) AS count,
            SUM(CASE WHEN od.type = 'percent' THEN od.value / 100 * (o.subtotal - o.line_discount_total) ELSE od.value END) AS amount
     FROM order_discounts od JOIN orders o ON o.id = od.order_id
     WHERE ${PAID} GROUP BY COALESCE(od.label, od.type), od.type ORDER BY amount DESC`, p
  );

  // discounts given on single dishes
  const [lineDiscs]: any = await db.execute(
    `SELECT COALESCE(oi.discount_label, oi.discount_type) AS label, 'item' AS type, COUNT(*) AS count, SUM(oi.discount_amount) AS amount
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE ${PAID} AND oi.is_voided = 0 AND oi.discount_amount > 0 GROUP BY COALESCE(oi.discount_label, oi.discount_type)`, p
  );
  discs.push(...lineDiscs);
  discs.sort((a: any, b: any) => Number(b.amount) - Number(a.amount));

  // VAT per rate: gross by rate (scaled by any order discount), then VAT is the part of it
  const [vatRows]: any = await db.execute(
    `SELECT COALESCE(oi.vat_rate, mi.vat_rate, 0) AS rate,
            SUM((${ITEM_GROSS} - oi.discount_amount) * (o.total / NULLIF(o.subtotal - o.line_discount_total, 0))) AS gross
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
     ${EXTRAS}
     WHERE ${PAID} AND oi.is_voided = 0
     GROUP BY COALESCE(oi.vat_rate, mi.vat_rate, 0) ORDER BY COALESCE(oi.vat_rate, mi.vat_rate, 0)`, p
  );

  // Voided items stay in the period until a Z claims them
  const [voidRows]: any = await db.execute(
    `SELECT oi.void_reason AS reason, CONCAT(e.first_name, ' ', e.last_name) AS employeeName,
            COUNT(*) AS count, SUM(${ITEM_GROSS}) AS amount
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN employees e ON e.id = oi.void_by
     ${EXTRAS}
     WHERE o.branch_id = ? AND oi.is_voided = 1 AND oi.z_report_id IS NULL
     GROUP BY oi.void_reason, e.id, e.first_name, e.last_name ORDER BY amount DESC`, p
  );

  const [declRows]: any = await db.execute(
    'SELECT method, amount FROM declarations WHERE branch_id = ? AND z_report_id IS NULL', [o.branchId]
  );

  const byPayment: EodPaymentRow[] = pay.map((r: any) => ({
    method: r.method, count: Number(r.count), amount: round2(Number(r.amount)), tips: round2(Number(r.tips || 0)),
  }));

  const onAccount = round2(Number(byPayment.find((r) => r.method === 'tab_client')?.amount ?? 0));
  const declarations: EodDeclarationRow[] = [];
  for (const method of DECLARABLE_METHODS) {
    const pr = byPayment.find((r) => r.method === method);
    const cr = custPay.find((r: any) => r.method === method);
    const expected = round2((pr?.amount ?? 0) + (pr?.tips ?? 0) + Number(cr?.amount ?? 0));   // what should be in the till: sales + tips + customers' payments by that method
    const d = declRows.find((r: any) => r.method === method);
    const declared = d ? round2(Number(d.amount)) : null;
    if (method === 'cash' || method === 'credit_card' || expected > 0 || declared !== null) {
      declarations.push({
        method, expected,
        declared,
        difference: declared === null ? null : round2(declared - expected),
      });
    }
  }

  const voids = voidRows.map((r: any) => ({
    reason: r.reason ?? null, employeeName: r.employeeName ?? null,
    count: Number(r.count), amount: round2(Number(r.amount)),
  }));
  const orders = Number(sum.orders);
  const net = round2(Number(sum.net));
  const vatByRate = vatRows.map((r: any) => {
    const rate = Number(r.rate);
    const gross = round2(Number(r.gross));
    const vat = round2(gross * rate / (100 + rate));
    return { rate, gross, vat, base: round2(gross - vat) };
  });

  return {
    kind: o.kind,
    reportNumber: o.reportNumber ?? null,
    branchName: branch?.name ?? '',
    periodStart: o.from.toISOString(),
    periodEnd: o.to.toISOString(),
    generatedAt: o.generatedAt.toISOString(),
    generatedBy: o.generatedBy,
    summary: {
      orders, guests: Number(sum.guests),
      gross: round2(Number(sum.gross)), discounts: round2(Number(sum.discounts)),
      net, vat: round2(vatByRate.reduce((a: number, v: any) => a + v.vat, 0)), tips: round2(Number(sum.tips)),
      rounding: round2(Number(sum.rounding)), onAccount: onAccount || undefined,
      collected: round2(net + Number(sum.tips) - onAccount),
      customerReceipts: custPay.length ? round2(custPay.reduce((n: number, r: any) => n + Number(r.amount), 0)) : undefined,
      avgCheck: orders ? round2(net / orders) : 0,
      voidsCount: voids.reduce((a: number, v: any) => a + v.count, 0),
      voidsTotal: round2(voids.reduce((a: number, v: any) => a + v.amount, 0)),
    },
    byPayment,
    cardBreakdown,
    customerReceipts: custPay.length ? custPay.map((r: any) => ({ method: r.method, count: Number(r.count), amount: round2(Number(r.amount)) })) : undefined,
    byKind: (['table', 'pos', 'delivery', 'takeaway'] as const).map((k) => { const r = kinds.find((x: any) => x.kind === k); return { kind: k, orders: Number(r?.orders ?? 0), amount: round2(Number(r?.amount ?? 0)) }; }).filter((x) => x.orders > 0),
    byGroup: groups.map((r: any) => ({
      groupId: r.groupId, namePrimary: r.namePrimary, nameSecondary: r.nameSecondary ?? null,
      quantity: Number(r.quantity), amount: round2(Number(r.amount)),
    })),
    byEmployee: emps.map((r: any) => ({
      employeeId: r.employeeId, name: r.name, orders: Number(r.orders), amount: round2(Number(r.amount)), tips: round2(Number(r.tips || 0)),
    })),
    discounts: discs.map((r: any) => ({
      label: r.label, type: r.type, count: Number(r.count), amount: round2(Number(r.amount)),
    })),
    vat: vatByRate,
    voids,
    declarations,
    declarationsEntered: declRows.length > 0,
    tipSplit: await computeTipSplit(db, o.branchId, o.from, o.to),
    autoClockedOut: o.autoClockedOut ?? [],
    autoCancelledOrders: o.autoCancelledOrders ?? 0,
  };
}
