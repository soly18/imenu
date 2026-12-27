import { Router, Request, Response } from 'express';
import { findSourceByKey, ingest, adapters, PROVIDERS, type InboundOrder } from '../services/inbound';

/** POST /api/inbound/:source — the door for orders that come from outside. Authenticated by the source's own key (header x-source-key), not by a staff login. */
const router = Router();
router.post('/:source', async (req: Request, res: Response) => {
  const code = String(req.params.source);
  if (!PROVIDERS.some((p) => p.code === code)) return res.status(404).json({ code: 'UNKNOWN_SOURCE' });
  const src = await findSourceByKey(code, String(req.header('x-source-key') || ''));
  if (!src || !src.enabled) return res.status(401).json({ code: 'BAD_KEY' });
  try {
    const norm = adapters[code]?.normalize ? adapters[code].normalize!(req.body) : (req.body as InboundOrder);
    const r = await ingest(src.branchId, code, norm, src.autoAccept, req.body);
    return res.status(r.duplicate ? 200 : 201).json({ success: true, orderId: r.orderId, duplicate: r.duplicate });
  } catch (e: any) { return res.status(e?.code === 'BAD_ORDER' ? 400 : 500).json({ code: e?.code || 'ERROR', error: e?.code === 'BAD_ORDER' ? e.message : 'Could not take the order' }); }
});
export default router;
