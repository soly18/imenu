import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { REPORTS, type ReportId } from '../services/analytics';
import { askBusiness, insightFor, translateMenu, getAiSettings, aiReady, DEFAULT_MODEL } from '../services/ai';

/** AI assistant (read-only over the reports) — managers and admins only. */
const router = Router();
const MANAGERS = requireRole('admin', 'manager');
const isDay = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const lang = (v: any) => (['he', 'en', 'ar', 'ru'].includes(String(v).slice(0, 2)) ? String(v).slice(0, 2) : 'en');
const fail = (res: Response, e: any) => {
  if (e?.code === 'AI_NOT_CONFIGURED') return res.status(409).json({ code: 'AI_NOT_CONFIGURED' });
  console.error('[ai]', e?.message);
  const code = e?.status === 401 ? 'AI_BAD_KEY' : e?.status === 429 || e?.status === 529 ? 'AI_BUSY' : 'AI_FAILED';
  return res.status(502).json({ code, message: String(e?.message || e) });
};

router.get('/status', authenticate, async (req: AuthRequest, res: Response) => {
  const s = await getAiSettings(req.user!.branchId); res.json({ ready: aiReady(s) });
});
router.get('/settings', authenticate, requireRole('admin'), async (req: AuthRequest, res: Response) => {
  const s = await getAiSettings(req.user!.branchId); res.json({ enabled: s.enabled, hasKey: !!s.apiKey, model: s.model });
});
router.put('/settings', authenticate, requireRole('admin'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const id = req.user!.branchId;
  const [[cur]]: any = await pool.execute('SELECT branch_id FROM ai_settings WHERE branch_id = ?', [id]);
  if (!cur) await pool.execute('INSERT INTO ai_settings (branch_id) VALUES (?)', [id]);
  await pool.execute('UPDATE ai_settings SET is_on = ?, model = ? WHERE branch_id = ?', [b.enabled ? 1 : 0, String(b.model || DEFAULT_MODEL).slice(0, 60), id]);
  if (typeof b.apiKey === 'string' && b.apiKey.trim()) await pool.execute('UPDATE ai_settings SET api_key = ? WHERE branch_id = ?', [b.apiKey.trim().slice(0, 300), id]);
  if (b.clearKey) await pool.execute('UPDATE ai_settings SET api_key = NULL WHERE branch_id = ?', [id]);
  res.json({ success: true });
});

router.post('/ask', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const h = Array.isArray(req.body?.messages) ? req.body.messages.filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim()) : [];
  if (!h.length || h[h.length - 1].role !== 'user') return res.status(400).json({ code: 'BAD_REQUEST' });
  try { res.json(await askBusiness(req.user!.branchId, h, lang(req.body.lang))); } catch (e) { fail(res, e); }
});
router.post('/insight', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const { report, from, to } = req.body || {};
  if (!REPORTS.includes(report) || !isDay(from) || !isDay(to)) return res.status(400).json({ code: 'BAD_REQUEST' });
  try { res.json({ text: await insightFor(req.user!.branchId, report as ReportId, from, to, lang(req.body.lang)) }); } catch (e) { fail(res, e); }
});
router.post('/menu/translate', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  try { res.json({ items: await translateMenu(req.user!.branchId, Number(req.body?.limit) || 40) }); } catch (e) { fail(res, e); }
});
router.post('/menu/apply', authenticate, MANAGERS, async (req: AuthRequest, res: Response) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  let n = 0;
  for (const it of items.slice(0, 100)) {
    const id = Number(it.id); if (!id) continue;
    const [r]: any = await pool.execute(
      `UPDATE menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id SET
         mi.name_secondary = IF(COALESCE(mi.name_secondary,'') = '' AND ? <> '', ?, mi.name_secondary),
         mi.name_ar = IF(COALESCE(mi.name_ar,'') = '' AND ? <> '', ?, mi.name_ar),
         mi.name_ru = IF(COALESCE(mi.name_ru,'') = '' AND ? <> '', ?, mi.name_ru)
       WHERE mi.id = ? AND mg.branch_id = ?`,
      [...[it.en, it.ar, it.ru].flatMap((v) => { const x = String(v || '').slice(0, 200); return [x, x]; }), id, req.user!.branchId]);
    n += r.affectedRows ? 1 : 0;
  }
  res.json({ success: true, updated: n });
});
export default router;
