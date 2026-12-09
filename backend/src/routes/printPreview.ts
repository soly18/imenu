import { Router, Response } from 'express';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { getMode, setMode, list, get, lastId } from '../services/printPreview';

const router = Router();

// GET /api/print-preview — { mode, lastId }: polled by the app to know when a new bon was "printed"
router.get('/', authenticate, requireRole('admin', 'manager'), async (_req: AuthRequest, res: Response) => res.json({ mode: await getMode(), lastId: lastId() }));
// PUT /api/print-preview { mode: 'off' | 'also' | 'only' }
router.put('/', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const m = req.body?.mode; if (m !== 'off' && m !== 'also' && m !== 'only') return res.status(400).json({ code: 'BAD_MODE' });
  await setMode(m); return res.json({ mode: m });
});
// GET /api/print-preview/list — the most recent bons (newest first)
router.get('/list', authenticate, requireRole('admin', 'manager'), (_req: AuthRequest, res: Response) => res.json(list()));
// GET /api/print-preview/:id — one bon as a PNG (base64)
router.get('/:id', authenticate, requireRole('admin', 'manager'), (req: AuthRequest, res: Response) => {
  const p = get(Number(req.params.id)); if (!p) return res.status(404).json({ code: 'NOT_FOUND' });
  return res.json({ id: p.id, at: p.at, address: p.address, width: p.width, height: p.height, png: p.png.toString('base64') });
});
export default router;
