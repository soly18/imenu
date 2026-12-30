import path from 'path';
import { shvaPending, shvaDeposit, shvaChangePasswordLogged, lastLog, latestChargeLog } from '../services/shvaWeb';
import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { newAgentToken, runAgentJob } from '../services/cardAgent';
import { shvaCancel } from '../services/shvaWeb';
import { slipLink, sanitizeSlip, newSlipToken, loadSlip, printSlip, slipHtml, slipText, Copy } from '../services/cardSlip';
import { resolvePrinter, langOf } from '../services/documents';
import { loadSettings, sendMessage, normalizePhone, Channel } from '../services/messaging';
import { agentDevice, PROVIDERS, providerOf, publicProviders, maskConfig, mergeConfig, checkKeyed } from '../services/cardTerminals';

const router = Router();
const MGR = requireRole('admin', 'manager');
const parse = (s: any) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const dto = (r: any) => ({ id: r.id, name: r.name, provider: r.provider, isActive: !!r.is_active, config: maskConfig(r.provider, parse(r.config)) });

router.get('/providers', authenticate, MGR, (_req, res) => res.json(publicProviders()));

// the terminals a cashier can pick (no settings, no secrets)
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute('SELECT * FROM card_terminals WHERE branch_id = ? ORDER BY sort_order, id', [req.user!.branchId]);
  const mgr = ['admin', 'manager'].includes(req.user!.role);
  res.json(rows.filter((r: any) => mgr || r.is_active).map((r: any) => mgr ? dto(r) : { id: r.id, name: r.name, provider: r.provider, isActive: !!r.is_active, transport: providerOf(r.provider)?.transport ?? 'none', config: {} })
    .map((x: any) => ({ ...x, transport: providerOf(x.provider)?.transport ?? 'none', ready: providerOf(x.provider)?.status === 'ready',
      ...(() => { const r = rows.find((y: any) => y.id === x.id); const c = parse(r?.config); const p = providerOf(r?.provider); return { canKey: !!p?.keyedCharge && c.allowKeyed === true, canToken: !!p?.tokenCharge && c.allowKeyed === true, keyedOnly: !!p?.keyedCharge && c.allowKeyed === true && !c.pinpadId }; })() })));
});

router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const p = providerOf(String(b.provider));
  if (!p || !String(b.name || '').trim()) return res.status(400).json({ code: 'BAD_REQUEST' });
  const cfg = mergeConfig(p.key, b.config || {}, {});
  const [r]: any = await pool.execute('INSERT INTO card_terminals (branch_id, name, provider, config, is_active) VALUES (?, ?, ?, ?, ?)', [req.user!.branchId, String(b.name).trim().slice(0, 80), p.key, JSON.stringify(cfg), b.isActive === false ? 0 : 1]);
  res.json({ id: r.insertId });
});
router.put('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[row]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!row) return res.status(404).json({ code: 'NOT_FOUND' });
  const b = req.body || {}; const p = providerOf(String(b.provider || row.provider));
  if (!p) return res.status(400).json({ code: 'BAD_REQUEST' });
  const cfg = mergeConfig(p.key, b.config || {}, p.key === row.provider ? parse(row.config) : {});
  await pool.execute('UPDATE card_terminals SET name = ?, provider = ?, config = ?, is_active = ? WHERE id = ?', [String(b.name ?? row.name).trim().slice(0, 80), p.key, JSON.stringify(cfg), b.isActive === false ? 0 : 1, row.id]);
  res.json({ success: true });
});
router.delete('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('DELETE FROM card_terminals WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  res.json({ success: true });
});
// a new key for the card program on the restaurant PC. Shown ONCE; the old key stops working at once.
router.post('/:id/agent-key', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[row]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!row || providerOf(row.provider)?.transport !== 'agent') return res.status(404).json({ code: 'NOT_FOUND' });
  const key = newAgentToken(); const cfg = parse(row.config); cfg.agentToken = key;
  await pool.execute('UPDATE card_terminals SET config = ? WHERE id = ?', [JSON.stringify(cfg), row.id]);
  res.json({ terminalId: row.id, key });
});
// actions of the terminal itself, run by the card program: setup = first time on a terminal (set the device id, download the Shva parameters); eod = end of day (deposit)
router.post('/:id/action', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[row]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  const action = String(req.body?.action || '');
  if (!row || providerOf(row.provider)?.transport !== 'agent' || !['setup', 'eod', 'status'].includes(action)) return res.status(400).json({ code: 'BAD_REQUEST' });
  const cfg = parse(row.config); const dev = agentDevice(cfg, row.provider);
  if (row.provider === 'verifone_psdk' && (!dev.shvaTerminalId || (action === 'setup' && !dev.deviceId))) return res.status(400).json({ code: 'MISSING_SETTINGS', message: action === 'setup' ? 'Fill the Shva terminal number and the Device ID first' : 'Fill the Shva terminal number first' });
  try { const r = await runAgentJob({ branchId: req.user!.branchId, terminalId: row.id, kind: action, payload: { device: dev, shvaTerminalId: dev.shvaTerminalId }, answerMs: 180_000 }); res.json({ ok: r.approved, message: r.message || '' }); }
  catch (e: any) { res.status(502).json({ ok: false, code: e?.code, message: String(e?.message || e) }); }
});
// does the terminal answer? (a network connection test; the simulator always answers)
router.post('/:id/test', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[row]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!row) return res.status(404).json({ code: 'NOT_FOUND' });
  const p = providerOf(row.provider);
  if (!p?.test) return res.json({ ok: false, message: p?.transport === 'device' ? 'Tested from the terminal itself' : 'No test for this terminal type' });
  res.json(await p.test(parse(row.config), row.id));
});

// Shva: how many approved transactions wait to be deposited / deposit them now
router.get('/:id(\\d+)/shva/pending', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[row]]: any = await pool.execute('SELECT id FROM card_terminals WHERE id = ? AND branch_id = ? AND provider = ?', [req.params.id, req.user!.branchId, 'shva_web']);
  if (!row) return res.status(404).json({ code: 'NOT_FOUND' });
  res.json({ pending: await shvaPending(row.id) });
});
router.post('/:id(\\d+)/shva/deposit', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[row]]: any = await pool.execute('SELECT id FROM card_terminals WHERE id = ? AND branch_id = ? AND provider = ?', [req.params.id, req.user!.branchId, 'shva_web']);
  if (!row) return res.status(404).json({ code: 'NOT_FOUND' });
  res.json(await shvaDeposit(row.id));
});

// Shva: change the web-service password at Shva, then keep the new one in the settings (the new password is never returned)
router.post('/:id(\\d+)/shva/change-password', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[row]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ? AND branch_id = ? AND provider = ?', [req.params.id, req.user!.branchId, 'shva_web']);
  if (!row) return res.status(404).json({ code: 'NOT_FOUND' });
  const np = String(req.body?.newPassword || ''); const cfg = parse(row.config);
  const r = await shvaChangePasswordLogged(cfg, np);
  if (r.ok) { cfg.password = np; await pool.execute('UPDATE card_terminals SET config = ? WHERE id = ?', [JSON.stringify(cfg), row.id]); }
  res.json({ ok: r.ok, message: r.message });
});
// the transcript of the last password change attempt, as a file to send to Shva
router.get('/:id(\\d+)/shva/log', authenticate, MGR, async (_req: AuthRequest, res: Response) => {
  if (!lastLog) return res.status(404).json({ code: 'NO_LOG' });
  res.setHeader('content-type', 'text/plain; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="${path.basename(lastLog.file)}"`); res.send('\ufeff' + lastLog.text.replace(/\n/g, '\r\n'));
});

// the newest failed-charge log (the card number is cut to the last 4 digits; no CVV / ID / phone), as a file to send to Shva
router.get('/:id(\\d+)/shva/charge-log', authenticate, MGR, async (_req: AuthRequest, res: Response) => {
  const l = latestChargeLog(); if (!l) return res.status(404).json({ code: 'NO_LOG' });
  res.setHeader('content-type', 'text/plain; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="${path.basename(l.file)}"`); res.send('\ufeff' + l.text.replace(/\r?\n/g, '\r\n'));
});

// ── Saved cards (tokens) of phone customers ──
const phoneKey = (v: any) => String(v ?? '').replace(/\D/g, '').slice(-9);
router.get('/saved', authenticate, async (req: AuthRequest, res: Response) => {
  const ph = phoneKey(req.query.phone); if (ph.length < 7) return res.json([]);
  const [rows]: any = await pool.execute('SELECT c.id, c.last4, c.brand, c.terminal_id AS terminalId FROM customer_cards c JOIN card_terminals t ON t.id = c.terminal_id AND t.is_active = 1 WHERE c.branch_id = ? AND c.phone = ? ORDER BY c.last_used_at DESC, c.id DESC LIMIT 5', [req.user!.branchId, ph]);
  res.json(rows);
});
router.delete('/saved/:id(\\d+)', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('DELETE FROM customer_cards WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]); res.json({ success: true });
});

// ── Charging ─────────────────────────────────────────────────────────────
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const dtoCp = (c: any) => ({ id: c.id, hasSlip: c.status === 'approved', status: c.status, approved: c.status === 'approved', unknown: c.status === 'unknown', canCancel: c.status === 'approved' && !c.payment_id && c.provider === 'shva_web', amount: Number(c.amount), authCode: c.auth_code, last4: c.last4, brand: c.brand, installments: c.installments, message: c.message, isTest: !!c.is_test });

// POST /api/card-terminals/charge { terminalId, orderId, amount, tip?, installments? } — the terminal asks the customer for the card; waits for the answer.
router.post('/charge', authenticate, async (req: AuthRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');                     // a card typed in a request must not be kept by any cache
  const b = req.body || {}; const branchId = req.user!.branchId;
  const [[row]]: any = await pool.execute('SELECT * FROM card_terminals WHERE id = ? AND branch_id = ? AND is_active = 1', [Number(b.terminalId), branchId]);
  const [[ord]]: any = await pool.execute("SELECT id, total, status FROM orders WHERE id = ? AND branch_id = ? AND status IN ('open','sent')", [Number(b.orderId), branchId]);
  const amount = r2(Number(b.amount) + (Number(b.tip) || 0));
  if (!row || !ord || !(amount > 0) || amount > Number(ord.total) * 2 + 1000) return res.status(400).json({ code: 'BAD_REQUEST' });
  const p = providerOf(row.provider);
  if (!p?.charge && !((b.keyed || b.savedCardId) && (p?.keyedCharge || p?.tokenCharge))) return res.status(409).json({ code: p ? 'NOT_INTEGRATED' : 'BAD_REQUEST', message: p?.transport === 'device' ? 'This terminal is charged from the app on the terminal itself' : undefined });
  const inst = Math.max(1, Math.min(36, Number(b.installments) || 1));
  const isKeyed = !!b.keyed || !!b.savedCardId;
  if (isKeyed) {
    // card-testing guard: a few failed typed cards in a short time lock typing for this user / this order (a manager can still take the card on the terminal)
    const [[f1]]: any = await pool.execute("SELECT COUNT(*) AS n FROM card_payments WHERE branch_id = ? AND keyed = 1 AND status = 'declined' AND created_by = ? AND created_at > NOW() - INTERVAL 15 MINUTE", [branchId, req.user!.employeeId]);
    const [[f2]]: any = await pool.execute("SELECT COUNT(*) AS n FROM card_payments WHERE order_id = ? AND keyed = 1 AND status = 'declined' AND created_at > NOW() - INTERVAL 30 MINUTE", [ord.id]);
    // TESTING PHASE: the lock is OFF. It switches on by itself for a terminal whose environment is "production", or when app_flags 'card_attempt_limit' = 'on'.
    const [[fl]]: any = await pool.execute("SELECT value FROM app_flags WHERE name = 'card_attempt_limit'");
    const lockOn = String(parse(row.config)?.environment || '') === 'production' || fl?.value === 'on';
    if (lockOn && (Number(f1.n) >= 6 || Number(f2.n) >= 4)) return res.status(429).json({ code: 'TOO_MANY_ATTEMPTS', message: ({ he: 'יותר מדי ניסיונות כושלים עם כרטיס. המתינו כמה דקות או פנו למנהל.', ar: 'محاولات فاشلة كثيرة بالبطاقة. انتظر بضع دقائق أو اطلب المدير.', ru: 'Слишком много неудачных попыток с картой. Подождите несколько минут или позовите менеджера.' } as Record<string, string>)[String(b.lang || '')] || 'Too many failed card attempts. Wait a few minutes or ask a manager.' });
  }
  // Never charge twice: an approved charge of this order that is not yet part of a payment is handed back as it is (lost answer, double tap, "try again"),
  // and a charge still running on a terminal blocks a second one.
  const [[done]]: any = await pool.execute("SELECT * FROM card_payments WHERE order_id = ? AND branch_id = ? AND status = 'approved' AND payment_id IS NULL AND amount = ? AND created_at > NOW() - INTERVAL 30 MINUTE ORDER BY id DESC LIMIT 1", [ord.id, branchId, amount]);
  if (done) return res.json(dtoCp(done));
  // a charge of this order whose answer never arrived may have gone through: no blind second charge until a manager has checked with Shva
  const [unk]: any = await pool.execute("SELECT id FROM card_payments WHERE order_id = ? AND branch_id = ? AND status = 'unknown' AND created_at > NOW() - INTERVAL 180 MINUTE", [ord.id, branchId]);
  if (unk.length) return res.status(409).json({ code: 'UNKNOWN_PENDING', id: unk[0].id, canResolve: ['admin', 'manager'].includes(req.user!.role) });
  const [[busy]]: any = await pool.execute("SELECT id FROM card_payments WHERE order_id = ? AND branch_id = ? AND status = 'pending' AND created_at > NOW() - INTERVAL 3 MINUTE LIMIT 1", [ord.id, branchId]);
  if (busy) return res.status(409).json({ code: 'CHARGE_IN_PROGRESS', message: 'A card charge for this order is still running on the terminal' });
  const [ins]: any = await pool.execute('INSERT INTO card_payments (branch_id, order_id, terminal_id, provider, status, amount, installments, keyed, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [branchId, ord.id, row.id, p.key, 'pending', amount, inst, isKeyed ? 1 : 0, req.user!.employeeId]);
  const id = ins.insertId;
  try {
    const cfg = parse(row.config);
    // keyed card (phone / delivery order): only for a terminal that allows it; the card details exist only inside this request and are dropped right after
    let keyed: any = null;
    if (b.keyed) { if (!p.keyedCharge || cfg.allowKeyed !== true) { throw Object.assign(new Error('Typing the card number is not allowed on this terminal'), { code: 'NOT_ALLOWED' }); } keyed = b.keyed; delete b.keyed; checkKeyed(keyed); }
    // a card saved earlier (the teller asked "does it end in 1234?" and the customer said yes): charged by its token, no card data needed
    let saved: any = null;
    if (b.savedCardId) {
      [[saved]] = await pool.execute('SELECT * FROM customer_cards WHERE id = ? AND branch_id = ? AND terminal_id = ?', [Number(b.savedCardId), branchId, row.id]) as any;
      if (!saved || !p.tokenCharge) throw Object.assign(new Error('This saved card cannot be used on this terminal'), { code: 'NOT_ALLOWED' });
    }
    const savePhone = phoneKey(keyed?.phone || b.savePhone), wantSave = !!keyed && b.saveCard === true && !!p.tokenCharge && savePhone.length >= 7;
    const out = await (saved ? p.tokenCharge!({ lang: String(b.lang || ''), amount, currency: 'ILS', orderId: ord.id, installments: inst, cfg, token: saved.token, terminalRowId: row.id, branchId, cardPaymentId: id })
      : keyed ? p.keyedCharge!({ lang: String(b.lang || ''), amount, currency: 'ILS', orderId: ord.id, installments: inst, cfg, keyed, saveToken: wantSave, terminalRowId: row.id, branchId, cardPaymentId: id })
      : p.charge!({ lang: String(b.lang || ''), amount, currency: 'ILS', orderId: ord.id, installments: inst, cfg, terminalRowId: row.id, branchId, cardPaymentId: id }));
    keyed = null;
    if (saved) { if (!out.last4) out.last4 = saved.last4; if (!out.brand) out.brand = saved.brand || undefined; if (out.approved) await pool.execute('UPDATE customer_cards SET last_used_at = NOW() WHERE id = ?', [saved.id]); }
    if (wantSave && out.approved && out.token && /^\d{4}$/.test(out.last4 || '')) {      // the customer agreed: only the token, the last 4 and the brand are kept
      try { await pool.execute('INSERT INTO customer_cards (branch_id, phone, terminal_id, provider, token, last4, brand, created_by) VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE last4 = VALUES(last4), brand = VALUES(brand)', [branchId, savePhone, row.id, p.key, String(out.token).slice(0, 160), out.last4, out.brand ?? null, req.user!.employeeId]); } catch { /* the charge went through; saving the card is best effort */ }
    }
    delete (out as any).token;
    const slip = out.approved ? sanitizeSlip(out.slip) : null;
    await pool.execute('UPDATE card_payments SET status = ?, txn_id = ?, auth_code = ?, last4 = ?, brand = ?, installments = ?, message = ?, is_test = ?, slip = ?, slip_token = ? WHERE id = ?',
      [out.approved ? 'approved' : 'declined', out.txnId ?? null, out.authCode ?? null, /^\d{4}$/.test(out.last4 || '') ? out.last4 : null, out.brand ?? null, out.installments ?? inst, (out.message || '').slice(0, 250) || null, out.isTest ? 1 : 0,
        slip ? JSON.stringify(slip) : null, out.approved ? newSlipToken() : null, id]);
    // the terminal is set to print the slip by itself: it is printed with the invoice when the order is paid (invoice, customer slip, cut, business slip), see printDocument
    if (out.approved && ['customer', 'both'].includes(String(cfg.autoSlip))) await pool.execute('UPDATE card_payments SET auto_slip = ? WHERE id = ?', [String(cfg.autoSlip), id]);
  } catch (e: any) {
    const lost = e?.code === 'UNKNOWN_RESULT';
    await pool.execute('UPDATE card_payments SET status = ?, message = ? WHERE id = ?', [lost ? 'unknown' : 'error', String(e?.message || e).slice(0, 250), id]);
    if (lost) console.error(`card payment ${id} (order ${ord.id}): no answer from the acquirer, the result is UNKNOWN`);
    const [[cp]]: any = await pool.execute('SELECT * FROM card_payments WHERE id = ?', [id]);
    return res.status(['NOT_INTEGRATED', 'NOT_ALLOWED'].includes(e?.code) ? 409 : e?.code === 'BAD_CARD' ? 400 : 502).json({ code: e?.code || 'TERMINAL_ERROR', ...dtoCp(cp) });
  }
  const [[cp]]: any = await pool.execute('SELECT * FROM card_payments WHERE id = ?', [id]);
  res.json(dtoCp(cp));
});

// POST /api/card-terminals/payments/:id/cancel — cancel an approved Shva charge that is not part of a paid order yet (reversal: the customer's card is released and nothing is deposited)
router.post('/payments/:id(\\d+)/cancel', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const [[cp]]: any = await pool.execute('SELECT * FROM card_payments WHERE id = ? AND branch_id = ?', [Number(req.params.id), branchId]);
  if (!cp) return res.status(404).json({ code: 'NOT_FOUND' });
  if (cp.status === 'cancelled') return res.json({ success: true, ...dtoCp(cp) });
  if (cp.status !== 'approved') return res.status(409).json({ code: 'NOT_APPROVED', ...dtoCp(cp) });
  if (cp.payment_id) return res.status(409).json({ ...dtoCp(cp), code: 'ATTACHED', message: 'This charge is already part of a paid order: it needs a refund' });
  if (cp.provider !== 'shva_web') return res.status(409).json({ ...dtoCp(cp), code: 'NOT_SUPPORTED', message: 'This kind of charge is cancelled on the terminal itself' });
  const r = await shvaCancel(cp.id, String(req.body?.lang || ''));
  if (r.ok) await pool.execute("UPDATE card_payments SET status = 'cancelled', message = ?, auto_slip = NULL WHERE id = ?", [`Cancelled (employee ${req.user!.employeeId})`, cp.id]);
  const [[after]]: any = await pool.execute('SELECT * FROM card_payments WHERE id = ?', [cp.id]);
  return res.status(r.ok ? 200 : r.code === 'ALREADY_DEPOSITED' ? 409 : 502).json({ ...dtoCp(after), success: r.ok, code: r.code, message: r.message });
});
// POST /api/card-terminals/payments/:id/resolve — a manager checked with Shva and nothing was charged: the order may be charged again
router.post('/payments/:id(\\d+)/resolve', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [r]: any = await pool.execute("UPDATE card_payments SET status = 'cancelled', message = ? WHERE id = ? AND branch_id = ? AND status = 'unknown'", [`A manager checked: nothing was charged (employee ${req.user!.employeeId})`, Number(req.params.id), req.user!.branchId]);
  res.json({ success: r.affectedRows > 0 });
});

// ── The credit slip of an approved card payment: print it (customer / merchant / both) or send it by SMS / WhatsApp ──
router.post('/payments/:id(\\d+)/slip/print', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, c = await loadSlip(Number(req.params.id), b, req.body?.lang);
  if (!c || c.status !== 'approved') return res.status(404).json({ code: 'NOT_FOUND' });
  const printerId = Number(req.body?.printerId) || await resolvePrinter(b, 'receipt', Number(req.body?.tillId) || null);
  if (!printerId) return res.status(400).json({ code: 'NO_PRINTER' });
  const w = String(req.body?.copies || 'customer'), copies: Copy[] = w === 'both' ? ['customer', 'merchant'] : w === 'merchant' ? ['merchant'] : ['customer'];
  try { await printSlip(c, b, printerId, copies); return res.json({ success: true }); }
  catch (e: any) { return res.status(502).json({ code: 'PRINT_FAILED', message: String(e.message || e) }); }
});
router.post('/payments/:id(\\d+)/slip/send', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, ch: Channel = req.body?.channel === 'whatsapp' ? 'whatsapp' : 'sms', c = await loadSlip(Number(req.params.id), b, req.body?.lang);
  if (!c || c.status !== 'approved') return res.status(404).json({ code: 'NOT_FOUND' });
  const ph = normalizePhone(String(req.body?.phone || '')); if (!ph) return res.status(400).json({ code: 'BAD_PHONE' });
  const s = await loadSettings(b), base = s.publicUrl || process.env.PUBLIC_URL || '';
  const link = await slipLink(c, b, base);
  const text = link ? `${c.business.name}\n₪${c.cp.amount.toFixed(2)}\n${link}` : slipText(c);
  const r = await sendMessage(b, ch, ph.local, text, link);
  return res.status(r.ok ? 200 : 502).json({ success: r.ok, response: r.response });
});
export const slipPublicRouter = Router();   // the page behind the link (no login: the 32-character random token is the key)
slipPublicRouter.get('/:token([a-f0-9]{32})', async (req, res) => {
  const [[row]]: any = await pool.execute("SELECT id, branch_id FROM card_payments WHERE slip_token = ? AND status = 'approved'", [req.params.token]);
  const c = row ? await loadSlip(row.id, row.branch_id, req.query.lang) : null;
  if (!c) return res.status(404).type('text/plain').send('Not found');
  res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:" });
  return res.type('html').send(slipHtml(c));
});

// POST /api/card-terminals/record — the cashier took the payment on a stand-alone terminal and enters the approval. Only last4 / approval / brand: never a full card number.
router.post('/record', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const branchId = req.user!.branchId;
  const [[ord]]: any = await pool.execute("SELECT id FROM orders WHERE id = ? AND branch_id = ? AND status IN ('open','sent')", [Number(b.orderId), branchId]);
  const amount = r2(Number(b.amount) + (Number(b.tip) || 0));
  const last4 = String(b.last4 || '').trim(), auth = String(b.authCode || '').trim().slice(0, 40);
  if (!ord || !(amount > 0) || (last4 && !/^\d{4}$/.test(last4))) return res.status(400).json({ code: 'BAD_REQUEST' });
  const [ins]: any = await pool.execute("INSERT INTO card_payments (branch_id, order_id, terminal_id, provider, status, amount, auth_code, last4, brand, installments, message, created_by) VALUES (?, ?, ?, 'manual', 'approved', ?, ?, ?, ?, ?, 'Entered by hand', ?)",
    [branchId, ord.id, Number(b.terminalId) || null, amount, auth || null, last4 || null, String(b.brand || '').slice(0, 30) || null, Math.max(1, Math.min(36, Number(b.installments) || 1)), req.user!.employeeId]);
  const [[cp]]: any = await pool.execute('SELECT * FROM card_payments WHERE id = ?', [ins.insertId]);
  res.json(dtoCp(cp));
});
export default router;
