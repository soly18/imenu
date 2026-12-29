import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { modulesOn } from './inventory';

/** Purchasing → receiving → credits → counts → alerts → sample data. Mounted under /api/inventory. */
const router = Router();
const MGR = requireRole('admin', 'manager');
const ANY = requireRole('admin', 'manager', 'cashier', 'waiter', 'kitchen');
const r3 = (n: number) => Math.round(n * 1000) / 1000, r2 = (n: number) => Math.round(n * 100) / 100;
const on = async (res: Response) => { if (!(await modulesOn()).inventory) { res.status(403).json({ code: 'MODULE_OFF' }); return false; } return true; };
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

/** Lots still on the shelf: receipts with an expiry, minus everything taken out (the oldest expiry goes first). */
export function openLots(moves: { qty: number; expiry: string | null }[]): { qty: number; expiry: string | null }[] {
  const lots = moves.filter((m) => m.qty > 0).map((m) => ({ qty: Number(m.qty), expiry: m.expiry }));
  let out = moves.filter((m) => m.qty < 0).reduce((a, m) => a + Math.abs(Number(m.qty)), 0);
  lots.sort((a, b) => (a.expiry ?? '9999-12-31').localeCompare(b.expiry ?? '9999-12-31'));
  for (const l of lots) { const t = Math.min(l.qty, out); l.qty = r3(l.qty - t); out = r3(out - t); }
  return lots.filter((l) => l.qty > 0.0005);
}

// ── purchase orders ──
const poSel = `SELECT p.id, p.supplier_id AS supplierId, s.name AS supplierName, p.status, DATE_FORMAT(p.expected,'%Y-%m-%d') AS expected, p.note, p.created_at AS createdAt, p.sent_at AS sentAt,
  (SELECT COUNT(*) FROM inv_po_lines l WHERE l.po_id = p.id) AS lineCount, (SELECT COALESCE(SUM(l.qty * l.unit_cost),0) FROM inv_po_lines l WHERE l.po_id = p.id) AS total
  FROM inv_pos p JOIN inv_suppliers s ON s.id = p.supplier_id`;
const poOut = (r: any) => ({ ...r, total: r2(Number(r.total)), lineCount: Number(r.lineCount) });

router.get('/pos', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const [rows]: any = await pool.execute(`${poSel} WHERE p.branch_id = ? ORDER BY p.id DESC LIMIT 100`, [req.user!.branchId]);
  res.json(rows.map(poOut));
});
// suggestion: what is below the minimum for a supplier, order up to twice the minimum, counting what is already on order
router.get('/pos/suggest', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const sid = Number(req.query.supplierId); if (!sid) return res.status(400).json({ code: 'BAD_SUPPLIER' });
  const [rows]: any = await pool.execute(`SELECT i.id AS itemId, i.name, i.unit, i.min_qty AS minQty, i.last_cost AS unitCost,
      COALESCE((SELECT SUM(m.qty) FROM inv_moves m WHERE m.item_id = i.id),0) AS qty,
      COALESCE((SELECT SUM(l.qty - l.received) FROM inv_po_lines l JOIN inv_pos p ON p.id = l.po_id WHERE l.item_id = i.id AND p.status IN ('sent','partial') AND l.qty > l.received),0) AS onOrder
    FROM inv_items i WHERE i.branch_id = ? AND i.supplier_id = ? AND i.is_active = 1 AND i.min_qty > 0`, [req.user!.branchId, sid]);
  res.json(rows.filter((r: any) => Number(r.qty) + Number(r.onOrder) < Number(r.minQty)).map((r: any) => ({ itemId: r.itemId, name: r.name, unit: r.unit, unitCost: Number(r.unitCost), qty: Math.max(1, Math.ceil(Number(r.minQty) * 2 - Number(r.qty) - Number(r.onOrder))) })));
});
router.get('/pos/:id(\\d+)', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const [[p]]: any = await pool.execute(`${poSel} WHERE p.id = ? AND p.branch_id = ?`, [req.params.id, req.user!.branchId]); if (!p) return res.status(404).json({ code: 'NOT_FOUND' });
  const [lines]: any = await pool.execute('SELECT l.id, l.item_id AS itemId, i.name, i.unit, l.qty, l.unit_cost AS unitCost, l.received FROM inv_po_lines l JOIN inv_items i ON i.id = l.item_id WHERE l.po_id = ? ORDER BY l.id', [p.id]);
  res.json({ ...poOut(p), items: lines.map((l: any) => ({ ...l, qty: Number(l.qty), unitCost: Number(l.unitCost), received: Number(l.received) })) });
});
const linesOf = async (b: any, branchId: number) => {
  const out: { itemId: number; qty: number; cost: number }[] = [];
  for (const l of Array.isArray(b?.lines) ? b.lines : []) {
    const qty = r3(Number(l?.qty)), id = Number(l?.itemId); if (!(qty > 0) || !id) continue;
    const [[it]]: any = await pool.execute('SELECT last_cost FROM inv_items WHERE id = ? AND branch_id = ?', [id, branchId]); if (!it) continue;
    out.push({ itemId: id, qty, cost: Number(l?.unitCost) > 0 ? r2(Number(l.unitCost)) : Number(it.last_cost) });
  }
  return out;
};
router.post('/pos', authenticate, ANY, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const sid = Number(req.body?.supplierId), lines = await linesOf(req.body, req.user!.branchId);
  const [[s]]: any = await pool.execute('SELECT id FROM inv_suppliers WHERE id = ? AND branch_id = ?', [sid, req.user!.branchId]);
  if (!s || !lines.length) return res.status(400).json({ code: 'BAD_ORDER' });
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.expected || '')) ? String(req.body.expected) : null;
  const [r]: any = await pool.execute("INSERT INTO inv_pos (branch_id, supplier_id, status, expected, note, created_by) VALUES (?,?,'draft',?,?,?)", [req.user!.branchId, sid, exp, String(req.body?.note ?? '').slice(0, 255) || null, req.user!.employeeId ?? null]);
  for (const l of lines) await pool.execute('INSERT INTO inv_po_lines (po_id, item_id, qty, unit_cost) VALUES (?,?,?,?)', [r.insertId, l.itemId, l.qty, l.cost]);
  res.status(201).json({ id: r.insertId });
});
router.put('/pos/:id(\\d+)', authenticate, ANY, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const [[p]]: any = await pool.execute('SELECT id, status FROM inv_pos WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]); if (!p) return res.status(404).json({ code: 'NOT_FOUND' });
  if (p.status !== 'draft') return res.status(409).json({ code: 'NOT_DRAFT' });
  const lines = await linesOf(req.body, req.user!.branchId); if (!lines.length) return res.status(400).json({ code: 'BAD_ORDER' });
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.expected || '')) ? String(req.body.expected) : null;
  await pool.execute('UPDATE inv_pos SET expected = ?, note = ? WHERE id = ?', [exp, String(req.body?.note ?? '').slice(0, 255) || null, p.id]);
  await pool.execute('DELETE FROM inv_po_lines WHERE po_id = ?', [p.id]);
  for (const l of lines) await pool.execute('INSERT INTO inv_po_lines (po_id, item_id, qty, unit_cost) VALUES (?,?,?,?)', [p.id, l.itemId, l.qty, l.cost]);
  res.json({ success: true });
});
router.post('/pos/:id(\\d+)/cancel', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const [r]: any = await pool.execute("UPDATE inv_pos SET status = 'cancelled' WHERE id = ? AND branch_id = ? AND status IN ('draft','sent')", [req.params.id, req.user!.branchId]);
  if (!r.affectedRows) return res.status(409).json({ code: 'CANNOT_CANCEL' }); res.json({ success: true });
});
// approve + send: marks the order as sent and gives the message text with ready WhatsApp / e-mail links
router.post('/pos/:id(\\d+)/send', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const [[p]]: any = await pool.execute(`${poSel} WHERE p.id = ? AND p.branch_id = ?`, [req.params.id, req.user!.branchId]); if (!p) return res.status(404).json({ code: 'NOT_FOUND' });
  if (!['draft', 'sent'].includes(p.status)) return res.status(409).json({ code: 'CANNOT_SEND' });
  const [lines]: any = await pool.execute('SELECT i.name, i.unit, l.qty FROM inv_po_lines l JOIN inv_items i ON i.id = l.item_id WHERE l.po_id = ? ORDER BY l.id', [p.id]);
  const [[b]]: any = await pool.execute('SELECT name FROM branches WHERE id = ?', [req.user!.branchId]);
  const [[s]]: any = await pool.execute('SELECT phone, email FROM inv_suppliers WHERE id = ?', [p.supplierId]);
  const he = req.body?.lang === 'he', UN: Record<string, string> = he ? { kg: 'ק"ג', g: 'גרם', l: 'ליטר', ml: 'מ"ל', unit: 'יח׳', box: 'קופסאות', pack: 'חבילות' } : {};
  const text = [`${he ? 'הזמנת רכש' : 'Purchase order'} #${p.id} — ${b?.name ?? ''}`, p.expected ? `${he ? 'לאספקה בתאריך' : 'Delivery on'}: ${p.expected}` : '', '', ...lines.map((l: any) => `• ${l.name} — ${Number(l.qty)} ${UN[l.unit] ?? l.unit}`), p.note ? `\n${p.note}` : ''].filter((x, i) => x !== '' || i === 2).join('\n');
  await pool.execute("UPDATE inv_pos SET status = 'sent', sent_at = COALESCE(sent_at, NOW()) WHERE id = ?", [p.id]);
  const ph = String(s?.phone || '').replace(/\D/g, '').replace(/^0/, '972');
  res.json({ success: true, text, whatsapp: ph ? `https://wa.me/${ph}?text=${encodeURIComponent(text)}` : null, mailto: s?.email ? `mailto:${s.email}?subject=${encodeURIComponent(`${he ? 'הזמנת רכש' : 'Purchase order'} #${p.id}`)}&body=${encodeURIComponent(text)}` : null });
});

// ── receiving goods (delivery note) ──
// POST /receipts { poId?, supplierId, docNo?, lines: [{ itemId, noteQty, receivedQty, noteCost, expiry? }] }
router.post('/receipts', authenticate, ANY, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const b = req.body ?? {}, bid = req.user!.branchId, isMgr = ['admin', 'manager'].includes(req.user!.role);
  const lines = (Array.isArray(b.lines) ? b.lines : []).map((l: any) => ({ itemId: Number(l.itemId), noteQty: r3(Math.max(0, Number(l.noteQty) || 0)), got: r3(Math.max(0, Number(l.receivedQty) || 0)), noteCost: r2(Math.max(0, Number(l.noteCost) || 0)), expiry: /^\d{4}-\d{2}-\d{2}$/.test(String(l.expiry || '')) ? String(l.expiry) : null })).filter((l: any) => l.itemId && (l.noteQty > 0 || l.got > 0));
  const sid = Number(b.supplierId); if (!sid || !lines.length) return res.status(400).json({ code: 'BAD_RECEIPT' });
  const [[s]]: any = await pool.execute('SELECT id FROM inv_suppliers WHERE id = ? AND branch_id = ?', [sid, bid]); if (!s) return res.status(404).json({ code: 'NOT_FOUND' });
  let po: any = null; const poLines = new Map<number, any>();
  if (b.poId) {
    const [pr]: any = await pool.execute('SELECT id, status FROM inv_pos WHERE id = ? AND branch_id = ? AND supplier_id = ?', [b.poId, bid, sid]); po = pr[0] ?? null;
    if (!po || !['sent', 'partial'].includes(po.status)) return res.status(409).json({ code: 'PO_NOT_OPEN' });
    const [pl]: any = await pool.execute('SELECT id, item_id, unit_cost FROM inv_po_lines WHERE po_id = ?', [po.id]); for (const l of pl) poLines.set(l.item_id, l);
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rc]: any = await conn.execute('INSERT INTO inv_receipts (branch_id, po_id, supplier_id, doc_no, note, employee_id) VALUES (?,?,?,?,?,?)', [bid, po?.id ?? null, sid, String(b.docNo ?? '').slice(0, 40) || null, String(b.note ?? '').slice(0, 255) || null, req.user!.employeeId ?? null]);
    let total = 0; const flags: any[] = [];
    for (const l of lines) {
      const [[it]]: any = await conn.execute('SELECT id, name, last_cost FROM inv_items WHERE id = ? AND branch_id = ?', [l.itemId, bid]); if (!it) continue;
      const agreed = Number(poLines.get(l.itemId)?.unit_cost ?? it.last_cost), noteCost = l.noteCost > 0 ? l.noteCost : agreed;
      let cost = noteCost;
      if (noteCost > agreed + 0.004) {
        if (isMgr) { await conn.execute('UPDATE inv_items SET last_cost = ? WHERE id = ?', [noteCost, it.id]); flags.push({ itemId: it.id, name: it.name, kind: 'priceAccepted', from: agreed, to: noteCost }); }
        else { cost = agreed; const diff = r2((noteCost - agreed) * l.got); if (diff > 0) await conn.execute("INSERT INTO inv_credits (branch_id, supplier_id, receipt_id, item_id, qty, amount, reason) VALUES (?,?,?,?,?,?,'price')", [bid, sid, rc.insertId, it.id, l.got, diff]); flags.push({ itemId: it.id, name: it.name, kind: 'priceCredit', from: agreed, to: noteCost }); }
      }
      if (l.got > 0) await conn.execute("INSERT INTO inv_moves (branch_id, item_id, kind, qty, unit_cost, expiry, note, employee_id, receipt_id) VALUES (?,?,'receive',?,?,?,?,?,?)", [bid, it.id, l.got, cost, l.expiry, `#${rc.insertId}`, req.user!.employeeId ?? null, rc.insertId]);
      total += l.got * noteCost;
      if (l.noteQty > l.got + 0.0004) { const short = r3(l.noteQty - l.got); await conn.execute("INSERT INTO inv_credits (branch_id, supplier_id, receipt_id, item_id, qty, amount, reason) VALUES (?,?,?,?,?,?,'shortage')", [bid, sid, rc.insertId, it.id, short, r2(short * noteCost)]); flags.push({ itemId: it.id, name: it.name, kind: 'shortage', qty: short }); }
      const pl = poLines.get(l.itemId); if (pl && l.got > 0) await conn.execute('UPDATE inv_po_lines SET received = received + ? WHERE id = ?', [l.got, pl.id]);
    }
    await conn.execute('UPDATE inv_receipts SET total = ? WHERE id = ?', [r2(total), rc.insertId]);
    if (po) { const [[o]]: any = await conn.execute('SELECT SUM(qty > received + 0.0004) AS open FROM inv_po_lines WHERE po_id = ?', [po.id]); await conn.execute('UPDATE inv_pos SET status = ? WHERE id = ?', [Number(o.open) > 0 ? 'partial' : 'received', po.id]); }
    await conn.commit();
    res.status(201).json({ id: rc.insertId, total: r2(total), flags });
  } catch (e) { await conn.rollback(); console.error('receipt failed', e); res.status(500).json({ code: 'RECEIPT_FAILED' }); } finally { conn.release(); }
});
router.get('/receipts', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const [rows]: any = await pool.execute(`SELECT r.id, r.po_id AS poId, s.name AS supplierName, r.doc_no AS docNo, r.total, r.created_at AS createdAt, (SELECT COUNT(*) FROM inv_credits c WHERE c.receipt_id = r.id) AS credits FROM inv_receipts r JOIN inv_suppliers s ON s.id = r.supplier_id WHERE r.branch_id = ? ORDER BY r.id DESC LIMIT 50`, [req.user!.branchId]);
  res.json(rows.map((r: any) => ({ ...r, total: Number(r.total), credits: Number(r.credits) })));
});

// ── credit requests (shortages, price differences) ──
router.get('/credits', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const [rows]: any = await pool.execute(`SELECT c.id, c.reason, c.qty, c.amount, c.status, c.created_at AS createdAt, s.name AS supplierName, i.name AS itemName, i.unit FROM inv_credits c JOIN inv_suppliers s ON s.id = c.supplier_id JOIN inv_items i ON i.id = c.item_id WHERE c.branch_id = ? ORDER BY c.status = 'open' DESC, c.id DESC LIMIT 100`, [req.user!.branchId]);
  res.json(rows.map((r: any) => ({ ...r, qty: Number(r.qty), amount: Number(r.amount) })));
});
router.post('/credits/:id(\\d+)/done', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  await pool.execute("UPDATE inv_credits SET status = 'done' WHERE id = ? AND branch_id = ?", [req.params.id, req.user!.branchId]); res.json({ success: true });
});

// ── a full count: the quantities counted on the shelf replace the book quantities ──
router.post('/count', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const bid = req.user!.branchId, out: any[] = []; let diffValue = 0;
  for (const c of Array.isArray(req.body?.counts) ? req.body.counts : []) {
    const id = Number(c?.itemId), q = r3(Number(c?.qty)); if (!id || !(q >= 0)) continue;
    const [[it]]: any = await pool.execute('SELECT id, name, last_cost, (SELECT COALESCE(SUM(qty),0) FROM inv_moves WHERE item_id = inv_items.id) AS qty FROM inv_items WHERE id = ? AND branch_id = ?', [id, bid]); if (!it) continue;
    const diff = r3(q - Number(it.qty)); if (Math.abs(diff) < 0.0005) continue;
    await pool.execute("INSERT INTO inv_moves (branch_id, item_id, kind, qty, unit_cost, note, employee_id) VALUES (?,?,'count',?,?,?,?)", [bid, id, diff, Number(it.last_cost), 'count', req.user!.employeeId ?? null]);
    const v = r2(diff * Number(it.last_cost)); diffValue += v; out.push({ itemId: id, name: it.name, diff, value: v });
  }
  res.json({ changes: out, diffValue: r2(diffValue) });
});

// ── alerts ──
router.get('/alerts', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const bid = req.user!.branchId;
  const [items]: any = await pool.execute(`SELECT i.id, i.name, i.unit, i.min_qty AS minQty, COALESCE((SELECT SUM(m.qty) FROM inv_moves m WHERE m.item_id = i.id),0) AS qty FROM inv_items i WHERE i.branch_id = ? AND i.is_active = 1`, [bid]);
  const [moves]: any = await pool.execute("SELECT item_id AS itemId, qty, DATE_FORMAT(expiry,'%Y-%m-%d') AS expiry FROM inv_moves WHERE branch_id = ? ORDER BY id", [bid]);
  const by = new Map<number, { qty: number; expiry: string | null }[]>(); for (const m of moves) { const a = by.get(m.itemId) ?? []; a.push({ qty: Number(m.qty), expiry: m.expiry || null }); by.set(m.itemId, a); }
  const low = items.filter((i: any) => Number(i.minQty) > 0 && Number(i.qty) < Number(i.minQty)).map((i: any) => ({ itemId: i.id, name: i.name, unit: i.unit, qty: r3(Number(i.qty)), minQty: Number(i.minQty) }));
  const soon = addDays(3), t = today(), expiring: any[] = [], expired: any[] = [];
  for (const i of items) for (const l of openLots(by.get(i.id) ?? [])) { if (!l.expiry) continue; const row = { itemId: i.id, name: i.name, unit: i.unit, qty: l.qty, expiry: l.expiry, days: Math.round((Date.parse(l.expiry) - Date.parse(t)) / 864e5) }; if (l.expiry < t) expired.push(row); else if (l.expiry <= soon) expiring.push(row); }
  const [[c]]: any = await pool.execute("SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS amount FROM inv_credits WHERE branch_id = ? AND status = 'open'", [bid]);
  const [[p]]: any = await pool.execute("SELECT COUNT(*) AS n FROM inv_pos WHERE branch_id = ? AND status IN ('sent','partial') AND expected IS NOT NULL AND expected < CURDATE()", [bid]);
  res.json({ low, expiring, expired, credits: { count: Number(c.n), amount: r2(Number(c.amount)) }, latePos: Number(p.n) });
});

// ── sample data, to see the whole cycle at once (admin; only into an empty module) ──
router.post('/demo', authenticate, requireRole('admin'), async (req: AuthRequest, res: Response) => {
  if (!(await on(res))) return;
  const bid = req.user!.branchId;
  try { await seedDemo(bid, res); } catch (e) {
    console.error('demo data failed', e);
    for (const t of ['inv_pos WHERE branch_id', 'inv_credits WHERE branch_id', 'inv_receipts WHERE branch_id', 'inv_moves WHERE branch_id', 'inv_items WHERE branch_id', 'inv_suppliers WHERE branch_id']) { try { await pool.execute(`DELETE FROM ${t} = ?`, [bid]); } catch { /* best effort */ } }
    if (!res.headersSent) res.status(500).json({ code: 'DEMO_FAILED' });
  }
});
async function seedDemo(bid: number, res: Response) {
  const [[n]]: any = await pool.execute('SELECT COUNT(*) AS n FROM inv_items WHERE branch_id = ?', [bid]); if (Number(n.n) > 0) return res.status(409).json({ code: 'NOT_EMPTY' });
  const sup: Record<string, number> = {};
  for (const [key, name, phone, terms, days] of [['veg', 'ירקות השרון', '0501112233', 'eom30', '0,2,4'], ['dairy', 'מחלבת הגליל', '0522223344', 'eom30', '1,3,5'], ['meat', 'בשר ובניו', '0533334455', 'net30', '0,3'], ['drinks', 'משקאות פלוס', '0544445566', 'eom60', '2'], ['dry', 'מזון יבש בע"מ', '0555556677', 'cash', '1,4']]) {
    const [r]: any = await pool.execute('INSERT INTO inv_suppliers (branch_id, name, phone, pay_terms, delivery_days) VALUES (?,?,?,?,?)', [bid, name, phone, terms, days]); sup[key] = r.insertId;
  }
  const raw: [string, string, string, string, number, number, number, number | null][] = [   // name, unit, category, supplier, min, cost, qty, expiry in days
    ['עגבניות', 'kg', 'ירקות', 'veg', 15, 6.5, 22, 4], ['מלפפונים', 'kg', 'ירקות', 'veg', 12, 5.2, 4, 2], ['בצל', 'kg', 'ירקות', 'veg', 10, 3.1, 18, 14], ['חסה', 'unit', 'ירקות', 'veg', 20, 4.5, 9, 1], ['לימון', 'kg', 'פירות', 'veg', 5, 7, 8, 9],
    ['גבינה צהובה', 'kg', 'מוצרי חלב', 'dairy', 6, 48, 9, 12], ['חלב 3%', 'l', 'מוצרי חלב', 'dairy', 20, 5.8, 11, 3], ['שמנת לבישול', 'l', 'מוצרי חלב', 'dairy', 8, 14, 12, 6], ['חמאה', 'kg', 'מוצרי חלב', 'dairy', 4, 38, 5, 20],
    ['בשר טחון', 'kg', 'בשר', 'meat', 10, 52, 6, -1], ['חזה עוף', 'kg', 'בשר', 'meat', 10, 28, 16, 3], ['אנטריקוט', 'kg', 'בשר', 'meat', 5, 98, 7, 5],
    ['קמח', 'kg', 'יבשים', 'dry', 25, 3.4, 60, 200], ['שמן קנולה', 'l', 'יבשים', 'dry', 15, 9.5, 8, 300], ['סוכר', 'kg', 'יבשים', 'dry', 10, 4.2, 30, null], ['מלח', 'kg', 'יבשים', 'dry', 5, 2, 12, null],
  ];
  const ids: Record<string, number> = {};
  const add = async (name: string, unit: string, cat: string, s: string, min: number, cost: number, qty: number, exp: number | null, vatExempt = false) => {
    if (ids[name]) return;   // a menu item with the same name as a raw material: keep one
    const [r]: any = await pool.execute('INSERT INTO inv_items (branch_id, name, unit, category, supplier_id, min_qty, last_cost, vat_exempt) VALUES (?,?,?,?,?,?,?,?)', [bid, name, unit, cat, sup[s], min, cost, vatExempt || cat === 'ירקות' || cat === 'פירות' ? 1 : 0]); ids[name] = r.insertId;
    if (qty > 0) await pool.execute("INSERT INTO inv_moves (branch_id, item_id, kind, qty, unit_cost, expiry, note) VALUES (?,?,'receive',?,?,?,'sample')", [bid, r.insertId, qty, cost, exp === null ? null : addDays(exp)]);
  };
  for (const x of raw) await add(...x, false);
  // items from the real menu (finished goods bought ready: they become stock items, cost 20-38% of the price)
  const [menu]: any = await pool.execute('SELECT i.name_primary AS name, g.name_primary AS grp, i.price FROM menu_items i JOIN menu_groups g ON g.id = i.group_id WHERE g.branch_id = ? ORDER BY g.sort_order, i.id LIMIT 12', [bid]);
  let k = 0; for (const m of menu) { k++; await add(String(m.name).slice(0, 80), 'unit', String(m.grp).slice(0, 40), 'drinks', 12, r2(Number(m.price) * (0.2 + 0.06 * (k % 4))) || 5, k % 3 === 0 ? 4 : 30 + k, 60); }
  // one order waiting for approval, one sent (late), one delivery already received with a shortage and a price credit
  const mkPo = async (s: string, status: string, expectedDays: number | null, lines: [string, number][], sentDays?: number) => {
    const [r]: any = await pool.execute('INSERT INTO inv_pos (branch_id, supplier_id, status, expected, sent_at) VALUES (?,?,?,?,?)', [bid, sup[s], status, expectedDays === null ? null : addDays(expectedDays), sentDays === undefined ? null : new Date(Date.now() - sentDays * 864e5)]);
    for (const [name, q] of lines) { const [[c]]: any = await pool.execute('SELECT last_cost FROM inv_items WHERE id = ?', [ids[name]]); await pool.execute('INSERT INTO inv_po_lines (po_id, item_id, qty, unit_cost) VALUES (?,?,?,?)', [r.insertId, ids[name], q, c.last_cost]); }
    return r.insertId;
  };
  await mkPo('veg', 'draft', 1, [['מלפפונים', 20], ['חסה', 30]]);
  await mkPo('meat', 'sent', -1, [['בשר טחון', 20], ['חזה עוף', 10]], 3);
  const [rc]: any = await pool.execute('INSERT INTO inv_receipts (branch_id, supplier_id, doc_no, total) VALUES (?,?,?,?)', [bid, sup.dairy, 'DN-4471', 740]);
  await pool.execute("INSERT INTO inv_credits (branch_id, supplier_id, receipt_id, item_id, qty, amount, reason) VALUES (?,?,?,?,?,?,'shortage')", [bid, sup.dairy, rc.insertId, ids['שמנת לבישול'], 3, 42]);
  await pool.execute("INSERT INTO inv_credits (branch_id, supplier_id, receipt_id, item_id, qty, amount, reason) VALUES (?,?,?,?,?,?,'price')", [bid, sup.dairy, rc.insertId, ids['חמאה'], 5, 15]);
  res.status(201).json({ success: true, suppliers: 5, items: Object.keys(ids).length });
}

export default router;
