import { Router, Response } from 'express';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { loadOps, saveOps, testAlert, recentAlerts } from '../services/opsAlerts';

const router = Router();
const ADMIN = requireRole('admin');

router.get('/', authenticate, ADMIN, async (_req, res: Response) => {
  const s = await loadOps();
  res.json({ enabled: s.enabled, phones: s.phones, relayEverSeen: s.relayEverSeen, alerts: await recentAlerts() });
});
router.put('/', authenticate, ADMIN, async (req: AuthRequest, res: Response) => {
  const phones = (Array.isArray(req.body?.phones) ? req.body.phones : []).map(String).map((p: string) => p.trim()).filter(Boolean);
  await saveOps({ enabled: req.body?.enabled === true, phones });
  res.json({ success: true });
});
router.post('/test', authenticate, ADMIN, async (req: AuthRequest, res: Response) => {
  const r = await testAlert(req.user!.branchId);
  res.status(r.ok ? 200 : 502).json({ success: r.ok, response: r.response });
});
export default router;
