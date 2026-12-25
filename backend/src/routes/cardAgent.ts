import { sanitizeSlip } from '../services/cardSlip';
import { Router, Request, Response } from 'express';
import { pool } from '../db/connection';
import { tokenOk, touchAgent } from '../services/cardAgent';

/** The card agent (a program on the restaurant PC) talks to the server here. It identifies itself with the terminal's agent key — no employee login. */
const router = Router();
const parse = (s: any) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function agentTerminal(req: Request) {
  const id = Number(req.query.terminalId ?? req.body?.terminalId);
  const [[row]]: any = id ? await pool.execute('SELECT * FROM card_terminals WHERE id = ? AND is_active = 1', [id]) : [[]];
  if (!row) return null;
  const cfg = parse(row.config);
  return tokenOk(String(req.header('x-agent-key') || ''), String(cfg.agentToken || '')) ? { row, cfg } : null;
}

// GET /api/card-agent/poll?terminalId=N&wait=20 — the agent asks for work; answers within `wait` seconds with a job or {job:null}.
router.get('/poll', async (req: Request, res: Response) => {
  const t = await agentTerminal(req); if (!t) return res.status(401).json({ code: 'UNAUTHORIZED' });
  const until = Date.now() + Math.min(25, Math.max(1, Number(req.query.wait) || 20)) * 1000;
  do {
    touchAgent(t.row.id);
    const [[j]]: any = await pool.execute("SELECT id, kind, payload FROM card_agent_jobs WHERE terminal_id = ? AND status = 'queued' AND created_at > NOW() - INTERVAL 60 SECOND ORDER BY id LIMIT 1", [t.row.id]);
    if (j) {
      const [u]: any = await pool.execute("UPDATE card_agent_jobs SET status = 'taken', taken_at = NOW() WHERE id = ? AND status = 'queued'", [j.id]);
      if (u.affectedRows) return res.json({ job: { id: j.id, kind: j.kind, payload: parse(j.payload) } });
    }
    await sleep(500);
  } while (Date.now() < until);
  res.json({ job: null });
});

// POST /api/card-agent/result { terminalId, jobId, ok, result }
router.post('/result', async (req: Request, res: Response) => {
  const t = await agentTerminal(req); if (!t) return res.status(401).json({ code: 'UNAUTHORIZED' });
  const b = req.body || {}; const result = b.result && typeof b.result === 'object' ? b.result : {};
  // keep only what we need — never anything resembling a full card number
  const clean = { approved: !!result.approved, authResult: String(result.authResult || '').slice(0, 40), uid: String(result.uid || '').slice(0, 80), authCode: String(result.authCode || '').slice(0, 40),
    last4: /^\d{4}$/.test(String(result.last4 || '')) ? String(result.last4) : '', brand: String(result.brand || '').slice(0, 30), message: String(result.message || '').slice(0, 250),
    slip: sanitizeSlip({ ...(result.receipts || {}), extra: result.extra }) };
  const [u]: any = await pool.execute("UPDATE card_agent_jobs SET status = ?, result = ?, done_at = NOW() WHERE id = ? AND terminal_id = ? AND status = 'taken'",
    [b.ok === false ? 'failed' : 'done', JSON.stringify(clean), Number(b.jobId), t.row.id]);
  res.json({ success: !!u.affectedRows });
});
export default router;
