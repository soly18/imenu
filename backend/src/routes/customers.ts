import { pendingNotes } from '../services/platformBilling';
import { Router, Request, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { listCustomers, getCustomer, statement, adjust, settle, SETTLE_METHODS } from '../services/customers';
import { langOf, resolvePrinter } from '../services/documents';
import { buildStatement, saveStatement, printStatement, statementHtml, statementSummary, statementTitle, StatementSelection } from '../services/statements';
import { loadSettings, sendMessage, sendEmail, normalizePhone } from '../services/messaging';
import { loadFtp, publishPage } from '../services/ftpPublish';

const router = Router();
export const publicStatementRouter = Router();
const MGR = requireRole('admin', 'manager');
const clip = (v: any, n: number) => { const t = String(v ?? '').trim().slice(0, n); return t || null; };

/** The editable fields of a customer file, checked. */
function fields(b: any) {
  const name = clip(b?.name, 100);
  const limit = Number(b?.creditLimit ?? 0);
  return {
    name, phone: clip(b?.phone, 50), taxId: clip(b?.taxId, 30), address: clip(b?.address, 200), email: clip(b?.email, 120), notes: clip(b?.notes, 255),
    creditLimit: Number.isFinite(limit) && limit >= 0 ? Math.round(limit * 100) / 100 : NaN,
    docMode: b?.docMode === 'invoice' ? 'invoice' : 'delivery_note', lang: langOf(b?.lang), isActive: b?.isActive === undefined ? true : !!b.isActive,
    groupId: Number(b?.groupId) > 0 ? Number(b.groupId) : null,
  };
}

const groupOk = async (branchId: number, id: number | null) => {
  if (!id) return true;
  const [g]: any = await pool.execute('SELECT id FROM customer_groups WHERE id = ? AND branch_id = ?', [id, branchId]);
  return g.length > 0;
};

// ── customer groups (categories) ──
router.get('/groups', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT g.id, g.name, g.name2, g.is_active AS isActive, (SELECT COUNT(*) FROM tab_clients c WHERE c.group_id = g.id) AS customers
       FROM customer_groups g WHERE g.branch_id = ? ORDER BY g.name`, [req.user!.branchId]);
  return res.json(rows.map((r: any) => ({ ...r, isActive: !!r.isActive, customers: Number(r.customers) })));
});
router.post('/groups', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const name = clip(req.body?.name, 100); if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const b = req.user!.branchId;
  const [dup]: any = await pool.execute('SELECT id FROM customer_groups WHERE branch_id = ? AND name = ?', [b, name]);
  if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('INSERT INTO customer_groups (branch_id, name, name2, is_active) VALUES (?,?,?,?)', [b, name, clip(req.body?.name2, 100), req.body?.isActive === false ? 0 : 1]);
  return res.status(201).json({ id: r.insertId });
});
router.put('/groups/:id(\\d+)', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id);
  const name = clip(req.body?.name, 100); if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const [dup]: any = await pool.execute('SELECT id FROM customer_groups WHERE branch_id = ? AND name = ? AND id <> ?', [b, name, id]);
  if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('UPDATE customer_groups SET name=?, name2=?, is_active=? WHERE id=? AND branch_id=?', [name, clip(req.body?.name2, 100), req.body?.isActive === false ? 0 : 1, id, b]);
  if (!r.affectedRows) return res.status(404).json({ code: 'NOT_FOUND' });
  return res.json({ ok: true });
});
router.delete('/groups/:id(\\d+)', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id);
  const [[u]]: any = await pool.execute('SELECT COUNT(*) AS n FROM tab_clients WHERE group_id = ? AND branch_id = ?', [id, b]);
  if (Number(u.n) > 0) return res.status(409).json({ code: 'GROUP_IN_USE' });
  await pool.execute('DELETE FROM customer_groups WHERE id = ? AND branch_id = ?', [id, b]);
  return res.json({ ok: true });
});

router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  return res.json(await listCustomers(req.user!.branchId, String(req.query.q || ''), req.query.active === '1'));
});

router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const f = fields(req.body);
  if (!f.name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  if (Number.isNaN(f.creditLimit)) return res.status(400).json({ code: 'BAD_LIMIT' });
  const b = req.user!.branchId;
  if (!(await groupOk(b, f.groupId))) return res.status(400).json({ code: 'BAD_GROUP' });
  const [dup]: any = await pool.execute('SELECT id FROM tab_clients WHERE branch_id = ? AND name = ? AND is_active = 1', [b, f.name]);
  if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute(
    `INSERT INTO tab_clients (branch_id, name, phone, tax_id, address, email, notes, credit_limit, doc_mode, lang, is_active, group_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [b, f.name, f.phone, f.taxId, f.address, f.email, f.notes, f.creditLimit, f.docMode, f.lang, f.isActive ? 1 : 0, f.groupId]);
  return res.status(201).json(await getCustomer(b, r.insertId));
});

router.put('/:id(\\d+)', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id);
  const cur = await getCustomer(b, id);
  if (!cur) return res.status(404).json({ code: 'NOT_FOUND' });
  const f = fields({ ...cur, ...req.body });
  if (!f.name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  if (Number.isNaN(f.creditLimit)) return res.status(400).json({ code: 'BAD_LIMIT' });
  if (!(await groupOk(b, f.groupId))) return res.status(400).json({ code: 'BAD_GROUP' });
  // while a customer owes money, how he is managed cannot change (his open documents are of the old kind)
  if (f.docMode !== cur.docMode && cur.openCount > 0) return res.status(409).json({ code: 'MODE_LOCKED' });
  if (!f.isActive && Math.abs(cur.balance) > 0.004) return res.status(409).json({ code: 'HAS_BALANCE' });
  await pool.execute(
    `UPDATE tab_clients SET name=?, phone=?, tax_id=?, address=?, email=?, notes=?, credit_limit=?, doc_mode=?, lang=?, is_active=?, group_id=? WHERE id=? AND branch_id=?`,
    [f.name, f.phone, f.taxId, f.address, f.email, f.notes, f.creditLimit, f.docMode, f.lang, f.isActive ? 1 : 0, f.groupId, id, b]);
  return res.json(await getCustomer(b, id));
});

/** One customer: the file, his balance and what is still open (to tick when he pays), plus the bank-like statement. */
router.get('/:id(\\d+)', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id);
  const c = await getCustomer(b, id);
  if (!c) return res.status(404).json({ code: 'NOT_FOUND' });
  const lines = await statement(b, id);
  return res.json({ customer: c, ledger: lines, open: [...lines].filter((l: any) => l.kind === 'charge' && l.open > 0.004).reverse(), pending: await pendingNotes(b, id) });
});

/** Total owed by everybody + the customers that owe, for the overview strip. */
router.get('/summary/all', authenticate, async (req: AuthRequest, res: Response) => {
  const rows = await listCustomers(req.user!.branchId, '', false);
  return res.json({ owed: Math.round(rows.filter((r) => r.balance > 0).reduce((n, r) => n + r.balance, 0) * 100) / 100, customers: rows.filter((r) => r.balance > 0.004).length });
});

router.post('/:id(\\d+)/settle', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id);
  const method = String(req.body?.method || 'cash');
  if (!(SETTLE_METHODS as readonly string[]).includes(method)) return res.status(400).json({ code: 'BAD_METHOD' });
  const alloc = String(req.body?.allocationNumber || '').replace(/\s+/g, '');
  if (alloc && !/^[0-9]{4,20}$/.test(alloc)) return res.status(400).json({ code: 'BAD_ALLOCATION' });
  try {
    const r = await settle(b, {
      customerId: id, chargeIds: Array.isArray(req.body?.chargeIds) ? req.body.chargeIds : [], amount: Number(req.body?.amount) || 0, method,
      lang: req.body?.lang ? langOf(req.body.lang) : undefined, terminalId: Number(req.body?.terminalId) || null, employeeId: req.user!.employeeId,
      allocationNumber: alloc || undefined,
    });
    return res.json(r);
  } catch (e: any) {
    const code = String(e.message || '');
    if (['BAD_AMOUNT', 'BAD_METHOD', 'NOTHING_TO_DO'].includes(code)) return res.status(400).json({ code });
    if (['CUSTOMER_NOT_FOUND', 'CHARGE_NOT_OPEN'].includes(code)) return res.status(409).json({ code });
    console.error('Settle failed:', e);
    return res.status(500).json({ code: 'SETTLE_FAILED' });
  }
});

/** Opening balance (+) or correction / credit (−), manager only. */
router.post('/:id(\\d+)/adjust', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id), amount = Number(req.body?.amount);
  if (!(await getCustomer(b, id))) return res.status(404).json({ code: 'NOT_FOUND' });
  if (!Number.isFinite(amount) || amount === 0) return res.status(400).json({ code: 'BAD_AMOUNT' });
  await adjust(b, id, amount, String(req.body?.note || ''), req.user!.employeeId);
  return res.json({ success: true });
});

// ── The statement (כרטסת): the rows chosen by ticking the first and the last, or by dates — print it, or send it by SMS / WhatsApp / email ──
const selOf = (b: any): StatementSelection => ({
  ids: Array.isArray(b?.ids) ? b.ids.map(Number).filter((n: number) => Number.isInteger(n)) : undefined,
  from: /^\d{4}-\d{2}-\d{2}$/.test(String(b?.from || '')) ? String(b.from) : undefined,
  to: /^\d{4}-\d{2}-\d{2}$/.test(String(b?.to || '')) ? String(b.to) : undefined,
  groupByDay: b?.groupByDay === true,
});

router.post('/:id(\\d+)/statement/preview', authenticate, async (req: AuthRequest, res: Response) => {
  try { return res.json(await buildStatement(req.user!.branchId, Number(req.params.id), selOf(req.body), req.body?.lang)); }
  catch (e: any) { return res.status(e.message === 'CUSTOMER_NOT_FOUND' ? 404 : 500).json({ code: e.message }); }
});

router.post('/:id(\\d+)/statement/print', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId;
  try {
    const snap = await buildStatement(b, Number(req.params.id), selOf(req.body), req.body?.lang);
    const pid = Number(req.body?.printerId) || await resolvePrinter(b, 'statement', Number(req.body?.terminalId) || null);
    if (!pid) return res.status(409).json({ code: 'NO_PRINTER' });
    await printStatement(b, snap, pid);
    return res.json({ success: true });
  } catch (e: any) {
    if (e.message === 'CUSTOMER_NOT_FOUND') return res.status(404).json({ code: e.message });
    return res.status(502).json({ code: 'PRINT_FAILED', error: String(e.message || e) });
  }
});

router.post('/:id(\\d+)/statement/send', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id), ch = req.body?.channel === 'email' ? 'email' : req.body?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
  try {
    const to = String(req.body?.to || '').trim();
    if (ch !== 'email' && !normalizePhone(to)) return res.status(400).json({ code: 'BAD_PHONE' });
    if (ch === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return res.status(400).json({ code: 'BAD_EMAIL' });
    const snap = await buildStatement(b, id, selOf(req.body), req.body?.lang);
    const token = await saveStatement(b, id, snap, req.user!.employeeId);
    const base = (await loadSettings(b)).publicUrl || process.env.PUBLIC_URL || '';
    // If FTP publishing is on, the app is not the one serving pages: the page goes to the website folder and that link is sent.
    // (A Public URL is only right when the app itself is reachable at that address.)
    const cfg = await loadSettings(b);
    if ((ch === 'sms' && !cfg.smsOn) || (ch === 'whatsapp' && !cfg.waOn)) return res.status(502).json({ success: false, response: `${ch} sending is switched off (Back Office → Documents → Messaging)` });
    let link = '';
    if (ch !== 'email' && (await loadFtp(b)).ftpOn) {
      const up = await publishPage(b, `${token}.html`, statementHtml(snap));
      if (!up.ok) return res.status(502).json({ success: false, response: `FTP: ${up.response}` });
      link = up.url!;
    } else if (base) link = `${base.replace(/\/+$/, '')}/s/${token}`;
    if (ch === 'email') {
      const r = await sendEmail(b, to, statementTitle(snap), statementHtml(snap, true), `${statementSummary(snap)}${link ? `\n${link}` : ''}`);
      return res.status(r.ok ? 200 : 502).json({ success: r.ok, response: r.response });
    }
    const text = link ? `${snap.business.name}\n${statementTitle(snap)} · ${snap.customer.name}\n${link}` : statementSummary(snap);
    const r = await sendMessage(b, ch, to, text, link);
    return res.status(r.ok ? 200 : 502).json({ success: r.ok, response: r.response });
  } catch (e: any) {
    if (e.message === 'CUSTOMER_NOT_FOUND') return res.status(404).json({ code: e.message });
    console.error('Statement send failed:', e);
    return res.status(500).json({ code: 'SEND_FAILED' });
  }
});

// The public page behind a link (no login: the random token is the key)
publicStatementRouter.get('/:token([a-f0-9]{32})', async (req: Request, res: Response) => {
  const [[d]]: any = await pool.execute('SELECT snapshot FROM customer_statements WHERE token = ?', [req.params.token]);
  if (!d) return res.status(404).type('text/plain').send('Not found');
  res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:" });
  return res.type('html').send(statementHtml(JSON.parse(d.snapshot)));
});

export default router;
