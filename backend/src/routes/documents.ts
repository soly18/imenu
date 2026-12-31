import { Router, Request, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { resolvePrinter, DOC_TYPES, REPORT_TYPES, PRINTABLE_TYPES, DocType, NEEDS_PAID, NEEDS_CUSTOMER, issueDocument, printDocument, docHtml, docName, docSummary, langOf, money, MARK } from '../services/documents';
import { loadFtp, publishPage } from '../services/ftpPublish';
import { payTokenOrder } from '../services/documents';
import { orderSlipsHtml, printOrderSlips } from '../services/cardSlip';
import { loadSettings, loadMail, sendEmail, sendMessage, normalizePhone, DEFAULT_SMS_BODY, DEFAULT_BASE_URL, DEFAULT_WA_PATH, DEFAULT_WA_BODY, Channel } from '../services/messaging';

const router = Router();
export const publicRouter = Router();
const MGR = requireRole('admin', 'manager');
const clip = (v: any, n: number) => { const t = String(v ?? '').trim().slice(0, n); return t || null; };

// ── Settings: per document type — on/off, printer, auto-print after payment, copies, first number ──
router.get('/settings', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId;
  const [rows]: any = await pool.execute('SELECT * FROM document_settings WHERE branch_id = ?', [b]);
  const [printers]: any = await pool.execute("SELECT id, name FROM printers WHERE branch_id = ? AND kind = 'network' AND is_active = 1 ORDER BY sort_order, id", [b]);
  const [terms]: any = await pool.execute('SELECT id, name FROM terminals WHERE branch_id = ? AND is_active = 1 ORDER BY id', [b]);
  const [tp]: any = await pool.execute('SELECT terminal_id, doc_type, printer_id FROM document_terminal_printers WHERE branch_id = ?', [b]);
  const [[br]]: any = await pool.execute('SELECT name, legal_name, tax_id, address, phone, email, doc_footer FROM branches WHERE id = ?', [b]);
  const [last]: any = await pool.execute('SELECT doc_type, MAX(seq) AS m FROM documents WHERE branch_id = ? GROUP BY doc_type', [b]);
  return res.json({
    types: [...DOC_TYPES, ...REPORT_TYPES].map((t) => { const r = rows.find((x: any) => x.doc_type === t); const l = last.find((x: any) => x.doc_type === t);
      return { type: t, enabled: r ? !!r.enabled : true, printerId: r?.printer_id ?? null, kind: (REPORT_TYPES as readonly string[]).includes(t) ? 'report' : 'document', autoPrint: r ? !!r.auto_print : t === 'invoice_receipt', copies: r?.copies ?? 1, startNo: r?.start_no ?? 1, lastNo: l ? Number(l.m) : 0 }; }),
    printers,
    terminals: terms.map((x: any) => ({ id: x.id, name: x.name, map: Object.fromEntries(tp.filter((m: any) => m.terminal_id === x.id).map((m: any) => [m.doc_type, m.printer_id])) })),
    business: { name: br.name, legalName: br.legal_name || '', taxId: br.tax_id || '', address: br.address || '', phone: br.phone || '', email: br.email || '', footer: br.doc_footer || '' },
  });
});

router.put('/settings', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, body = req.body || {};
  for (const t of body.types || []) {
    if (!PRINTABLE_TYPES.includes(t.type)) continue;
    const printerId = t.printerId ? Number(t.printerId) : null;
    if (printerId) { const [ok]: any = await pool.execute("SELECT 1 FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network'", [printerId, b]); if (!ok.length) return res.status(400).json({ code: 'BAD_PRINTER' }); }
    await pool.execute(
      `INSERT INTO document_settings (branch_id, doc_type, enabled, printer_id, auto_print, copies, start_no) VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), printer_id = VALUES(printer_id), auto_print = VALUES(auto_print), copies = VALUES(copies), start_no = VALUES(start_no)`,
      [b, t.type, t.enabled === false ? 0 : 1, printerId, t.autoPrint ? 1 : 0, Math.max(1, Math.min(5, Number(t.copies) || 1)), Math.max(1, Math.round(Number(t.startNo) || 1))]);
  }
  for (const m of body.terminalPrinters || []) {
    if (!PRINTABLE_TYPES.includes(m.type) || !Number(m.terminalId)) continue;
    const [tk]: any = await pool.execute('SELECT id FROM terminals WHERE id = ? AND branch_id = ?', [m.terminalId, b]); if (!tk.length) continue;
    if (!m.printerId) { await pool.execute('DELETE FROM document_terminal_printers WHERE branch_id = ? AND terminal_id = ? AND doc_type = ?', [b, m.terminalId, m.type]); continue; }
    const [pk]: any = await pool.execute("SELECT id FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network'", [m.printerId, b]); if (!pk.length) return res.status(400).json({ code: 'BAD_PRINTER' });
    await pool.execute('INSERT INTO document_terminal_printers (branch_id, terminal_id, doc_type, printer_id) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE printer_id = VALUES(printer_id)', [b, m.terminalId, m.type, m.printerId]);
  }
  if (body.business) {
    const x = body.business;
    await pool.execute('UPDATE branches SET name = COALESCE(?, name), legal_name = ?, tax_id = ?, address = ?, phone = ?, email = ?, doc_footer = ? WHERE id = ?',
      [clip(x.name, 100), clip(x.legalName, 150), clip(x.taxId, 50), clip(x.address, 255), clip(x.phone, 50), clip(x.email, 120), clip(x.footer, 255), b]);
  }
  return res.json({ success: true });
});

async function saveFtp(b: number, f: any) {
  const cur = await loadFtp(b);
  const pass = typeof f.ftpPass === 'string' && !f.ftpPass.startsWith('••••') ? f.ftpPass : cur.ftpPass;
  const url = String(f.ftpUrl || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) throw new Error('BAD_URL');
  await pool.execute(
    `INSERT INTO messaging_settings (branch_id, ftp_on, ftp_host, ftp_port, ftp_secure, ftp_self_signed, ftp_user, ftp_pass, ftp_dir, ftp_url, ftp_keep_days) VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE ftp_on=VALUES(ftp_on), ftp_host=VALUES(ftp_host), ftp_port=VALUES(ftp_port), ftp_secure=VALUES(ftp_secure), ftp_self_signed=VALUES(ftp_self_signed), ftp_user=VALUES(ftp_user), ftp_pass=VALUES(ftp_pass), ftp_dir=VALUES(ftp_dir), ftp_url=VALUES(ftp_url), ftp_keep_days=VALUES(ftp_keep_days)`,
    [b, f.ftpOn ? 1 : 0, String(f.ftpHost || '').trim().slice(0, 150), Math.max(1, Math.min(65535, Number(f.ftpPort) || 21)), f.ftpSecure ? 1 : 0, f.ftpSelfSigned ? 1 : 0, String(f.ftpUser || '').trim().slice(0, 150), pass.slice(0, 200),
     String(f.ftpDir || '/').trim().slice(0, 200), url.slice(0, 200), Math.max(1, Math.min(365, Number(f.ftpKeepDays) || 14))]);
}

async function saveMail(b: number, m: any) {
  const cur = await loadMail(b);
  const pass = typeof m.smtpPass === 'string' && !m.smtpPass.startsWith('••••') ? m.smtpPass : cur.smtpPass;
  const port = Math.max(1, Math.min(65535, Number(m.smtpPort) || 587));
  await pool.execute(
    `INSERT INTO messaging_settings (branch_id, mail_on, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, mail_from) VALUES (?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE mail_on=VALUES(mail_on), smtp_host=VALUES(smtp_host), smtp_port=VALUES(smtp_port), smtp_secure=VALUES(smtp_secure), smtp_user=VALUES(smtp_user), smtp_pass=VALUES(smtp_pass), mail_from=VALUES(mail_from)`,
    [b, m.mailOn ? 1 : 0, String(m.smtpHost || '').trim().slice(0, 150), port, m.smtpSecure ? 1 : 0, String(m.smtpUser || '').trim().slice(0, 150), pass.slice(0, 200), String(m.mailFrom || '').trim().slice(0, 150)]);
}

// ── Messaging (Pulseem) settings ──
router.get('/messaging', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const s = await loadSettings(req.user!.branchId);
  const mail = await loadMail(req.user!.branchId);
  const ftpS = await loadFtp(req.user!.branchId);
  return res.json({ ftp: { ...ftpS, ftpPass: ftpS.ftpPass ? '••••' : '' }, mail: { ...mail, smtpPass: mail.smtpPass ? '••••' : '' }, defaults: { baseUrl: DEFAULT_BASE_URL, authHeader: 'APIKey', smsPath: '/api/v1/SmsApi/SendSms', smsBody: DEFAULT_SMS_BODY, waPath: DEFAULT_WA_PATH, waBody: DEFAULT_WA_BODY }, ...s, apiKey: s.apiKey ? '••••' + s.apiKey.slice(-4) : '', password: s.password ? '••••' : '', hasApiKey: !!s.apiKey });
});
router.put('/messaging', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, x = req.body || {}, cur = await loadSettings(b);
  if (x.mail) await saveMail(b, x.mail);
  if (x.ftp) { try { await saveFtp(b, x.ftp); } catch { return res.status(400).json({ code: 'BAD_URL' }); } }
  const secret = (nv: any, old: string) => (typeof nv === 'string' && !nv.startsWith('••••') ? nv.trim() : old);
  const base = String(x.baseUrl || cur.baseUrl).trim();
  if (!/^https?:\/\//i.test(base)) return res.status(400).json({ code: 'BAD_URL' });
  await pool.execute(
    `INSERT INTO messaging_settings (branch_id, base_url, auth_header, api_key, username, password, sender, wa_from, sms_on, sms_path, sms_body, wa_on, wa_path, wa_body, public_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE base_url=VALUES(base_url), auth_header=VALUES(auth_header), api_key=VALUES(api_key), username=VALUES(username), password=VALUES(password), sender=VALUES(sender), wa_from=VALUES(wa_from),
       sms_on=VALUES(sms_on), sms_path=VALUES(sms_path), sms_body=VALUES(sms_body), wa_on=VALUES(wa_on), wa_path=VALUES(wa_path), wa_body=VALUES(wa_body), public_url=VALUES(public_url)`,
    [b, base.slice(0, 200), String(x.authHeader || cur.authHeader).trim().slice(0, 60), secret(x.apiKey, cur.apiKey).slice(0, 300), String(x.username ?? cur.username).slice(0, 100), secret(x.password, cur.password).slice(0, 100),
     String(x.sender ?? cur.sender).trim().slice(0, 40), String(x.waFrom ?? cur.waFrom).trim().slice(0, 40), x.smsOn ? 1 : 0, String(x.smsPath ?? cur.smsPath).trim().slice(0, 200), String(x.smsBody ?? cur.smsBody) || DEFAULT_SMS_BODY,
     x.waOn ? 1 : 0, String(x.waPath ?? cur.waPath).trim().slice(0, 200), String(x.waBody ?? cur.waBody), String(x.publicUrl ?? cur.publicUrl).trim().replace(/\/+$/, '').slice(0, 200)]);
  return res.json({ success: true });
});
router.post('/messaging/test', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (req.body?.channel === 'ftp') {
    const name = require('crypto').randomBytes(16).toString('hex') + '.html';
    const r = await publishPage(req.user!.branchId, name, '<!doctype html><meta charset="utf-8"><title>iMenu</title><p style="font-family:sans-serif">iMenu test ✔</p>');
    return res.json({ ok: r.ok, response: r.ok ? `${r.url}` : r.response });
  }
  if (req.body?.channel === 'email') return res.json(await sendEmail(req.user!.branchId, String(req.body?.to || ''), 'iMenu test', '<p>iMenu test ✔</p>', 'iMenu test ✔'));
  const ch: Channel = req.body?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
  const r = await sendMessage(req.user!.branchId, ch, String(req.body?.phone || ''), 'iMenu test ✔', 'https://example.com');
  return res.json(r);
});

// The last attempts to send a document: what was sent where, and exactly what the gateway answered (manager)
router.get('/messages/recent', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT m.id, m.channel, m.phone, m.status, m.response, m.created_at AS createdAt, d.doc_type AS docType, d.seq AS number
       FROM document_messages m JOIN documents d ON d.id = m.document_id WHERE d.branch_id = ? ORDER BY m.id DESC LIMIT 20`, [req.user!.branchId]);
  return res.json(rows);
});

// ── Issue / read / print / send ──
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT d.id, d.doc_type AS type, d.seq AS number, d.customer_name AS customerName, d.customer_phone AS customerPhone, d.total, d.created_at AS createdAt,
            (SELECT COUNT(*) FROM document_messages m WHERE m.document_id = d.id AND m.status = 'sent') AS sent
       FROM documents d WHERE d.branch_id = ? AND d.order_id = ? ORDER BY d.id DESC`, [req.user!.branchId, Number(req.query.orderId) || 0]);
  return res.json(rows.map((r: any) => ({ ...r, total: Number(r.total), sent: Number(r.sent) })));
});

router.get('/:id(\\d+)', authenticate, async (req: AuthRequest, res: Response) => {
  const [[d]]: any = await pool.execute('SELECT id, doc_type, seq, snapshot, token FROM documents WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!d) return res.status(404).json({ code: 'NOT_FOUND' });
  return res.json({ id: d.id, type: d.doc_type, number: d.seq, token: d.token, ...JSON.parse(d.snapshot) });
});

router.post('/', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, type = req.body?.type as DocType, orderId = Number(req.body?.orderId);
  if (!DOC_TYPES.includes(type) || !orderId) return res.status(400).json({ code: 'BAD_REQUEST' });
  const [[st]]: any = await pool.execute('SELECT enabled FROM document_settings WHERE branch_id = ? AND doc_type = ?', [b, type]);
  if (st && !st.enabled) return res.status(409).json({ code: 'TYPE_DISABLED' });
  const [[o]]: any = await pool.execute('SELECT id, status FROM orders WHERE id = ? AND branch_id = ?', [orderId, b]);
  if (!o) return res.status(404).json({ code: 'NOT_FOUND' });
  if (o.status === 'cancelled') return res.status(409).json({ code: 'ORDER_CANCELLED' });
  if (NEEDS_PAID[type] && o.status !== 'paid') return res.status(409).json({ code: 'NOT_PAID' });
  const c = req.body?.customer || {};
  const customer = { name: clip(c.name, 150), taxId: clip(c.taxId, 30), phone: clip(c.phone, 30) };
  if (NEEDS_CUSTOMER[type] && !customer.name) return res.status(400).json({ code: 'CUSTOMER_REQUIRED' });
  const r = await issueDocument({ branchId: b, orderId, type, lang: langOf(req.body?.lang), customer, employeeId: req.user!.employeeId });
  return res.status(201).json(r);
});

router.post('/:id(\\d+)/print', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId;
  const [[d]]: any = await pool.execute('SELECT doc_type FROM documents WHERE id = ? AND branch_id = ?', [req.params.id, b]);
  if (!d) return res.status(404).json({ code: 'NOT_FOUND' });
  const [[st]]: any = await pool.execute('SELECT copies FROM document_settings WHERE branch_id = ? AND doc_type = ?', [b, d.doc_type]);
  const printerId = Number(req.body?.printerId) || await resolvePrinter(b, d.doc_type, Number(req.body?.terminalId) || null);
  if (!printerId) return res.status(400).json({ code: 'NO_PRINTER' });
  try {
    // a copy of the invoice goes out with the credit slip(s) of the same order, right under it
    const [[od]]: any = await pool.execute('SELECT order_id AS orderId, lang, doc_type AS type FROM documents WHERE id = ? AND branch_id = ?', [req.params.id, b]);
    await printDocument(Number(req.params.id), b, printerId, Number(req.body?.copies) || st?.copies || 1, od?.orderId && od.type === 'invoice_receipt' ? { orderId: Number(od.orderId), copies: ['customer'], lang: od.lang } : undefined);
    return res.json({ success: true });
  }
  catch (e: any) { return res.status(502).json({ code: 'PRINT_FAILED', message: String(e.message || e) }); }
});

router.post('/:id(\\d+)/send', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId, ch: Channel = req.body?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
  const [[d]]: any = await pool.execute('SELECT id, doc_type, seq, total, token, lang, snapshot, order_id AS orderId FROM documents WHERE id = ? AND branch_id = ?', [req.params.id, b]);
  if (!d) return res.status(404).json({ code: 'NOT_FOUND' });
  if (req.body?.channel === 'email') {   // e-mail: the document itself is the body of the mail; the first time out is the ORIGINAL, later ones COPY
    const to = String(req.body?.to || req.body?.phone || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return res.status(400).json({ code: 'BAD_EMAIL' });
    const [cl]: any = await pool.execute('UPDATE documents SET original_printed_at = NOW() WHERE id = ? AND original_printed_at IS NULL', [d.id]);
    const claimedE = cl.affectedRows === 1, markE = claimedE ? 'original' : 'copy', snapE = JSON.parse(d.snapshot);
    const r = await sendEmail(b, to, `${snapE.business.name} · ${docName(langOf(d.lang), d.doc_type)} ${d.seq}`, docHtml(snapE, markE, await orderSlipsHtml(Number(d.orderId), b, d.lang)), `${docSummary(snapE)}\n${MARK[langOf(d.lang)][markE]}`);
    if (!r.ok && claimedE) await pool.execute('UPDATE documents SET original_printed_at = NULL WHERE id = ?', [d.id]);
    if (r.ok) void import('../services/platformBilling').then((m) => m.postPlatformCharge(d.id)).catch(() => {});
    return res.status(r.ok ? 200 : 502).json({ success: r.ok, response: r.response });
  }
  const ph = normalizePhone(String(req.body?.phone || '')); if (!ph) return res.status(400).json({ code: 'BAD_PHONE' });
  const s = await loadSettings(b);
  // A link works only when the system has a public address; otherwise (a till on the local network) the message carries the document as text.
  const base = s.publicUrl || process.env.PUBLIC_URL || '';
  const snap = JSON.parse(d.snapshot);
  // With FTP publishing on, the app is not the one serving pages: the document page goes to the website folder and that link is sent.
  if ((ch === 'sms' && !s.smsOn) || (ch === 'whatsapp' && !s.waOn)) return res.status(502).json({ success: false, response: `${ch === 'sms' ? 'sms' : 'whatsapp'} sending is switched off (Back Office → Documents → Messaging)` });
  // the same document to the same phone by the same channel within a minute is a double tap / double call: answer as sent, send nothing
  const [[dup]]: any = await pool.execute("SELECT id FROM document_messages WHERE document_id = ? AND channel = ? AND phone = ? AND status = 'sent' AND created_at > NOW() - INTERVAL 60 SECOND LIMIT 1", [d.id, ch, ph.local]);
  if (dup) return res.json({ success: true, response: 'already sent a moment ago' });
  // The same rule as on paper: the first time a document leaves the system (printed OR sent) it is the ORIGINAL, every time after that a COPY.
  const [claim]: any = await pool.execute('UPDATE documents SET original_printed_at = NOW() WHERE id = ? AND original_printed_at IS NULL', [d.id]);
  const claimed = claim.affectedRows === 1, mark = claimed ? 'original' : 'copy';
  const giveBack = async () => { if (claimed) await pool.execute('UPDATE documents SET original_printed_at = NULL WHERE id = ?', [d.id]); };
  let link = '';
  if ((await loadFtp(b)).ftpOn) {
    // the original keeps its link for good; a copy gets a link of its own, so a later copy never changes what the customer already holds
    const file = claimed ? d.token : require('crypto').randomBytes(16).toString('hex');
    const up = await publishPage(b, `${file}.html`, docHtml(snap, mark, await orderSlipsHtml(Number(d.orderId), b, d.lang)));
    if (!up.ok) { await giveBack(); return res.status(502).json({ success: false, response: `FTP: ${up.response}` }); }
    link = up.url!;
  } else if (base) link = `${base.replace(/\/+$/, '')}/d/${d.token}`;
  const markName = MARK[langOf(d.lang)][mark];
  const text = link ? `${snap.business.name}\n${docName(langOf(d.lang), d.doc_type)} ${d.seq} · ₪${money(Number(d.total))} · ${markName}\n${link}` : `${docSummary(snap)}\n${markName}`;
  const r = await sendMessage(b, ch, ph.local, text, link);
  if (!r.ok) await giveBack();
  await pool.execute('INSERT INTO document_messages (document_id, channel, phone, status, response) VALUES (?,?,?,?,?)', [d.id, ch, ph.local, r.ok ? 'sent' : 'failed', r.response.slice(0, 500)]);
  if (r.ok) await pool.execute('UPDATE documents SET customer_phone = COALESCE(customer_phone, ?) WHERE id = ?', [ph.local, d.id]);
  if (r.ok) void import('../services/platformBilling').then((m) => m.postPlatformCharge(d.id)).catch(() => {});
  return res.status(r.ok ? 200 : 502).json({ success: r.ok, response: r.response });
});

// The public page behind the link (no login: the 32-character random token is the key)
publicRouter.get('/:token([a-f0-9]{32})', async (req: Request, res: Response) => {
  const [[d]]: any = await pool.execute('SELECT snapshot, order_id AS orderId, branch_id AS bid, lang FROM documents WHERE token = ?', [req.params.token]);
  if (!d) return res.status(404).type('text/plain').send('Not found');
  res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:" });
  return res.type('html').send(docHtml(JSON.parse(d.snapshot), undefined, d.orderId ? await orderSlipsHtml(Number(d.orderId), Number(d.bid), d.lang) : ''));
});

export default router;


// ── Pay page of a bill (the QR on the printed bill). A placeholder for now: shows the amount; the payment methods (credit card, 10bis, Cibus, Goodi…) plug in here later. ──
export const payRouter = Router();
payRouter.get('/:token', async (req, res) => {
  const id = payTokenOrder(req.params.token);
  if (!id) return res.status(404).send('Not found');
  const [[o]]: any = await pool.execute(`SELECT o.total, o.status, COALESCE(CAST(o.seq AS CHAR), o.order_number) AS no, b.name FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ?`, [id]);
  if (!o) return res.status(404).send('Not found');
  const esc = (v: any) => String(v ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]!));
  res.set('Cache-Control', 'no-store').type('html').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.name)}</title><style>body{font-family:system-ui,Arial,sans-serif;background:#f3f4f6;margin:0;padding:24px;color:#111;text-align:center}.p{max-width:420px;margin:40px auto;background:#fff;border-radius:16px;padding:28px;box-shadow:0 1px 8px #0002}.a{font-size:40px;font-weight:800;margin:14px 0}small{color:#666}</style></head><body><div class="p"><h2>${esc(o.name)}</h2><div>#${esc(o.no)}</div><div class="a">₪${Number(o.total).toFixed(2)}</div>${o.status === 'paid' ? '<b>✓ Paid</b>' : '<small>Online payment is coming soon.<br>Please pay at the table.</small>'}</div></body></html>`);
});
