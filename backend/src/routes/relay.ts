import { Router, Request, Response, NextFunction } from 'express';
import { pollJobs, finishJob, tokenOk, relayConfigured } from '../services/printRelay';

/** Called by the print relay program in the restaurant (not by the app): authenticated with RELAY_TOKEN from the server's .env. */
const router = Router();

router.use((req: Request, res: Response, next: NextFunction) => {
  if (!relayConfigured()) return res.status(503).json({ code: 'RELAY_OFF', message: 'RELAY_TOKEN is not set on the server' });
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m || !tokenOk(m[1])) return res.status(401).json({ code: 'BAD_TOKEN' });
  next();
});

router.get('/ping', (_req, res) => res.json({ ok: true }));

// GET /api/relay/poll?wait=25 — waits up to `wait` seconds for print jobs
router.get('/poll', async (req: Request, res: Response) => {
  const wait = Math.min(30, Math.max(0, Number(req.query.wait) || 0)) * 1000;
  return res.json({ jobs: await pollJobs(wait) });
});

// POST /api/relay/result { id, ok, error? }
router.post('/result', (req: Request, res: Response) => {
  const b = req.body || {};
  return res.json({ ok: finishJob(String(b.id || ''), !!b.ok, b.error) });
});

export default router;
