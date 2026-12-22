import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { buildAnalytics, REPORTS, type ReportId } from '../services/analytics';
import { sendReportMail } from '../services/reportMail';
import { buildReportDoc, toHtml, toPdf } from '../services/reportDoc';

/** Management reports over a date range (paid orders, by the time they were closed). */
const router = Router();
const MANAGERS = requireRole('admin', 'manager');

const isDay = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

// Daily report by email — settings (recipients are employees that have an email address)
router.get('/mail/settings', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId;
  const [[c]]: any = await pool.execute('SELECT is_on, send_time, employee_ids FROM report_mail WHERE branch_id = ?', [b]);
  const [emps]: any = await pool.execute(`SELECT id, CONCAT(first_name, ' ', last_name) AS name, email FROM employees WHERE branch_id = ? AND is_active = 1 AND email IS NOT NULL AND email <> '' AND role IN ('admin','manager') ORDER BY first_name`, [b]);
  return res.json({ on: !!c?.is_on, time: c?.send_time || '23:30', employeeIds: String(c?.employee_ids || '').split(',').map(Number).filter(Boolean), candidates: emps });
});
router.put('/mail/settings', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const b = req.user!.branchId; const time = /^\d{2}:\d{2}$/.test(String(req.body?.time)) ? String(req.body.time) : '23:30';
  const ids = (Array.isArray(req.body?.employeeIds) ? req.body.employeeIds : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0).slice(0, 30).join(',');
  await pool.execute('INSERT INTO report_mail (branch_id, is_on, send_time, employee_ids) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE is_on = VALUES(is_on), send_time = VALUES(send_time), employee_ids = VALUES(employee_ids)', [b, req.body?.on ? 1 : 0, time, ids]);
  return res.json({ ok: true });
});
// POST /api/analytics/mail/send-now { from, to, employeeIds? } — send the report for that range now
router.post('/mail/send-now', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const today = new Date().toISOString().slice(0, 10);
  const from = isDay(req.body?.from) ? req.body.from : today, to = isDay(req.body?.to) ? req.body.to : from;
  const ids = Array.isArray(req.body?.employeeIds) ? req.body.employeeIds.map(Number) : undefined;
  const rep = REPORTS.includes(req.body?.report) ? req.body.report as ReportId : 'summary';
  const r = await sendReportMail(req.user!.branchId, from, to, ids, rep);
  return res.json({ success: r.sent > 0, ...r });
});

// GET /api/analytics/:report/export?format=pdf|html&lang=he&from=&to= — the report with charts as a PDF or a self-contained HTML page
router.get('/:report/export', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const report = String(req.params.report) as ReportId;
  if (!REPORTS.includes(report)) return res.status(404).json({ code: 'UNKNOWN_REPORT' });
  const today = new Date().toISOString().slice(0, 10);
  const from = isDay(req.query.from) ? String(req.query.from) : today, to = isDay(req.query.to) ? String(req.query.to) : from;
  const format = req.query.format === 'html' ? 'html' : 'pdf';
  try {
    const doc = await buildReportDoc(req.user!.branchId, report, from, to, String(req.query.lang || 'en'));
    const name = `${report}_${from}${from === to ? '' : '_' + to}.${format}`;
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    if (format === 'html') { res.type('text/html; charset=utf-8'); return res.send(toHtml(doc)); }
    res.type('application/pdf'); return res.send(toPdf(doc));
  } catch (e: any) { console.error('[analytics export]', report, e?.message); return res.status(500).json({ code: 'EXPORT_FAILED', message: String(e?.message || e) }); }
});

// GET /api/analytics/:report?from=YYYY-MM-DD&to=YYYY-MM-DD
router.get('/:report', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const report = String(req.params.report) as ReportId;
  if (!REPORTS.includes(report)) return res.status(404).json({ code: 'UNKNOWN_REPORT' });
  const today = new Date().toISOString().slice(0, 10);
  const from = isDay(req.query.from) ? String(req.query.from) : today;
  const to = isDay(req.query.to) ? String(req.query.to) : from;
  if (from > to) return res.status(400).json({ code: 'BAD_RANGE' });
  try { return res.json(await buildAnalytics(pool, req.user!.branchId, report, from, to)); }
  catch (e: any) { console.error('[analytics]', report, e?.message); return res.status(500).json({ code: 'REPORT_FAILED', message: String(e?.message || e) }); }
});

export default router;
