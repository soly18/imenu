import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { listCustomers, getCustomer, statement, adjust, settle, SETTLE_METHODS } from '../services/customers';
import { langOf } from '../services/documents';

const router = Router();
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
  };
}

router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  return res.json(await listCustomers(req.user!.branchId, String(req.query.q || ''), req.query.active === '1'));
});

router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const f = fields(req.body);
  if (!f.name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  if (Number.isNaN(f.creditLimit)) return res.status(400).json({ code: 'BAD_LIMIT' });
  const b = req.user!.branchId;
  const [dup]: any = await pool.execute('SELECT id FROM tab_clients WHERE branch_id = ? AND name = ? AND is_active = 1', [b, f.name]);
  if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute(
    `INSERT INTO tab_clients (branch_id, name, phone, tax_id, address, email, notes, credit_limit, doc_mode, lang, is_active) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [b, f.name, f.phone, f.taxId, f.address, f.email, f.notes, f.creditLimit, f.docMode, f.lang, f.isActive ? 1 : 0]);
  return res.status(201).json(await getCustomer(b, r.insertId));
});

router.put('/:id(\\d+)', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id);
  const cur = await getCustomer(b, id);
  if (!cur) return res.status(404).json({ code: 'NOT_FOUND' });
  const f = fields({ ...cur, ...req.body });
  if (!f.name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  if (Number.isNaN(f.creditLimit)) return res.status(400).json({ code: 'BAD_LIMIT' });
  // while a customer owes money, how he is managed cannot change (his open documents are of the old kind)
  if (f.docMode !== cur.docMode && cur.openCount > 0) return res.status(409).json({ code: 'MODE_LOCKED' });
  if (!f.isActive && Math.abs(cur.balance) > 0.004) return res.status(409).json({ code: 'HAS_BALANCE' });
  await pool.execute(
    `UPDATE tab_clients SET name=?, phone=?, tax_id=?, address=?, email=?, notes=?, credit_limit=?, doc_mode=?, lang=?, is_active=? WHERE id=? AND branch_id=?`,
    [f.name, f.phone, f.taxId, f.address, f.email, f.notes, f.creditLimit, f.docMode, f.lang, f.isActive ? 1 : 0, id, b]);
  return res.json(await getCustomer(b, id));
});

/** One customer: the file, his balance and what is still open (to tick when he pays), plus the bank-like statement. */
router.get('/:id(\\d+)', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, id = Number(req.params.id);
  const c = await getCustomer(b, id);
  if (!c) return res.status(404).json({ code: 'NOT_FOUND' });
  const lines = await statement(b, id);
  return res.json({ customer: c, ledger: lines, open: [...lines].filter((l: any) => l.kind === 'charge' && l.open > 0.004).reverse() });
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
  try {
    const r = await settle(b, {
      customerId: id, chargeIds: Array.isArray(req.body?.chargeIds) ? req.body.chargeIds : [], amount: Number(req.body?.amount) || 0, method,
      lang: req.body?.lang ? langOf(req.body.lang) : undefined, terminalId: Number(req.body?.terminalId) || null, employeeId: req.user!.employeeId,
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

export default router;
