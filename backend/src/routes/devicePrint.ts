import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, AuthRequest } from '../middleware/auth';
import { devicePoll, deviceFinish, onlineTerminals } from '../services/deviceBridge';
import { printTest } from '../services/bonPrinter';

/** Called by the app on a terminal that has a printer inside it (signed-in staff): fetch print jobs, report the result. */
const router = Router();
router.use(authenticate);

async function ownTerminal(req: AuthRequest, id: any): Promise<number | null> {
  const tid = Number(id); if (!Number.isInteger(tid) || tid <= 0) return null;
  const [r]: any = await pool.execute('SELECT id FROM terminals WHERE id = ? AND branch_id = ?', [tid, req.user!.branchId]);
  return r.length ? tid : null;
}

// GET /api/device-print/poll?terminalId=2&wait=25
router.get('/poll', async (req: AuthRequest, res: Response) => {
  const tid = await ownTerminal(req, req.query.terminalId); if (!tid) return res.status(400).json({ code: 'BAD_TERMINAL' });
  const wait = Math.min(30, Math.max(0, Number(req.query.wait) || 0)) * 1000;
  return res.json({ jobs: await devicePoll(tid, wait) });
});

// POST /api/device-print/result { terminalId, id, ok, error? }
router.post('/result', async (req: AuthRequest, res: Response) => {
  const tid = await ownTerminal(req, req.body?.terminalId); if (!tid) return res.status(400).json({ code: 'BAD_TERMINAL' });
  return res.json({ ok: deviceFinish(String(req.body?.id || ''), tid, !!req.body?.ok, req.body?.error) });
});

// GET /api/device-print/online — terminals of this business whose built-in printer is connected right now
router.get('/online', async (req: AuthRequest, res: Response) => {
  const [r]: any = await pool.execute('SELECT id FROM terminals WHERE branch_id = ?', [req.user!.branchId]);
  const mine = new Set(r.map((x: any) => x.id)); return res.json({ online: onlineTerminals().filter((id) => mine.has(id)) });
});

// POST /api/device-print/test { terminalId, lang? } — a test bon (Hebrew included) on that terminal's built-in printer, 58 mm
router.post('/test', async (req: AuthRequest, res: Response) => {
  const tid = await ownTerminal(req, req.body?.terminalId); if (!tid) return res.status(400).json({ code: 'BAD_TERMINAL' });
  try { await printTest(`Terminal ${tid}`, `terminal:${tid}`, 384, req.body?.lang || null); return res.json({ success: true }); }
  catch (e: any) { return res.status(502).json({ success: false, message: String(e?.message || e) }); }
});

export default router;
