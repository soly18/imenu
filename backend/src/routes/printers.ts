import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { printTest } from '../services/bonPrinter';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { relayConfigured, relayOnline, relayLastSeenSec, relayCopies } from '../services/printRelay';

const router = Router();
const MGR = requireRole('admin', 'manager');
const map = (r: any) => ({ id: r.id, name: r.name, kind: r.kind, address: r.address ?? null, paperDots: r.paper_dots ?? 576, lang: r.lang ?? null, clearAfterDays: r.clear_after_days ?? 1, isDefault: !!r.is_default, isActive: !!r.is_active, sortOrder: r.sort_order });

// GET /api/printers/relay — is the print relay of the restaurant connected? (a server outside the restaurant prints through it)
router.get('/relay', authenticate, MGR, (_req, res) => res.json({ configured: relayConfigured(), online: relayOnline(), lastSeenSec: relayLastSeenSec(), copies: relayCopies() }));

// ── Print functions (Kitchen, Bar…) and which printers each prints on, per terminal ──
const fnMap = (r: any) => ({ id: r.id, name: r.name, nameSecondary: r.name_secondary ?? null, isDefault: !!r.is_default, isActive: !!r.is_active, sortOrder: r.sort_order });

// GET /api/printers/functions — with their printer settings: [{ terminalId: null | id, printerIds: [...] }]
router.get('/functions', authenticate, async (req: AuthRequest, res: Response) => {
  const all = req.query.all === '1' && ['admin', 'manager'].includes(req.user!.role);
  const [fns]: any = await pool.execute(`SELECT * FROM print_functions WHERE branch_id = ? ${all ? '' : 'AND is_active = 1'} ORDER BY sort_order, id`, [req.user!.branchId]);
  const [maps]: any = await pool.execute(`SELECT fp.function_id AS f, fp.terminal_id AS t, fp.printer_id AS p FROM function_printers fp JOIN print_functions pf ON pf.id = fp.function_id WHERE pf.branch_id = ? ORDER BY fp.sort_order, fp.id`, [req.user!.branchId]);
  return res.json(fns.map((f: any) => {
    const mine = maps.filter((m: any) => m.f === f.id), terms = [...new Set(mine.map((m: any) => m.t ?? null))] as (number | null)[];
    return { ...fnMap(f), mappings: terms.map((t) => ({ terminalId: t, printerIds: mine.filter((m: any) => (m.t ?? null) === t).map((m: any) => m.p) })) };
  }));
});

// GET /api/printers/terminals — every terminal (till, tablet, payment terminal) with the printer it sends each function's bon to.
// map: { [functionId]: printerIds[] }.  `defaults` is what terminals without settings of their own use.
router.get('/terminals', authenticate, async (req: AuthRequest, res: Response) => {
  const all = req.query.all === '1' && ['admin', 'manager'].includes(req.user!.role);
  const [terms]: any = await pool.execute(`SELECT id, name, ip_address AS ip, is_active AS isActive, is_scale AS isScale, scale_model AS scaleModel, scale_port AS scalePort, scale_baud AS scaleBaud, scale_format AS scaleFormat, scale_query AS scaleQuery, scale_tare_cmd AS scaleTareCmd, scale_zero_cmd AS scaleZeroCmd, scale_connection AS scaleConnection, scale_stop_bits AS scaleStopBits, scale_flow AS scaleFlow, scale_usb AS scaleUsb FROM terminals WHERE branch_id = ? ${all ? '' : 'AND is_active = 1'} ORDER BY id`, [req.user!.branchId]);
  const [rows]: any = await pool.execute(`SELECT fp.terminal_id AS t, fp.function_id AS f, fp.printer_id AS p FROM function_printers fp JOIN print_functions pf ON pf.id = fp.function_id WHERE pf.branch_id = ? ORDER BY fp.sort_order, fp.id`, [req.user!.branchId]);
  const mapOf = (t: number | null) => { const m: Record<number, number[]> = {}; for (const r of rows) if ((r.t ?? null) === t) (m[r.f] || (m[r.f] = [])).push(r.p); return m; };
  return res.json({ defaults: mapOf(null), terminals: terms.map((x: any) => { const map = mapOf(x.id);
    const { isScale, scaleModel, scalePort, scaleBaud, scaleFormat, scaleQuery, scaleTareCmd, scaleZeroCmd, scaleConnection, scaleStopBits, scaleFlow, scaleUsb, ...rest } = x;
    return { ...rest, isActive: !!x.isActive, scale: { on: !!isScale, model: scaleModel || '', port: scalePort || '', baud: scaleBaud ? Number(scaleBaud) : 0, format: scaleFormat || '8none', query: scaleQuery || '', tareCmd: scaleTareCmd || '', zeroCmd: scaleZeroCmd || '', connection: scaleConnection === 'external' ? 'external' : 'builtin', stopBits: Number(scaleStopBits) === 2 ? 2 : 1, flow: scaleFlow === 'hardware' ? 'hardware' : 'none', usb: scaleUsb || '' }, configured: Object.keys(map).length > 0, map }; }) });
});

const clipT = (v: any, n: number) => { const t = String(v ?? '').trim().slice(0, n); return t || null; };
const termBody = (b: any) => {
  const sc = b?.scale || {}; const baud = Number(sc.baud);
  return {
    name: String(b?.name ?? '').trim().slice(0, 100), ip: b?.ip ? String(b.ip).trim().slice(0, 45) : null,
    scaleOn: sc.on ? 1 : 0, scaleModel: clipT(sc.model, 40), scalePort: clipT(sc.port, 60), scaleBaud: Number.isFinite(baud) && baud >= 300 && baud <= 921600 ? Math.round(baud) : null,
    scaleFormat: /^[78](none|even|odd)$/.test(String(sc.format)) ? sc.format : '8none',
    scaleConnection: sc.connection === 'external' ? 'external' : 'builtin', scaleStopBits: Number(sc.stopBits) === 2 ? 2 : 1, scaleFlow: sc.flow === 'hardware' ? 'hardware' : 'none', scaleUsb: /^[0-9a-f]{4}:[0-9a-f]{4}$/i.test(String(sc.usb || '')) ? String(sc.usb).toLowerCase() : null, scaleQuery: clipT(sc.query, 60), scaleTare: clipT(sc.tareCmd, 60), scaleZero: clipT(sc.zeroCmd, 60),
  };
};
router.post('/terminals', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = termBody(req.body); if (!b.name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const [r]: any = await pool.execute('INSERT INTO terminals (branch_id, name, ip_address, is_scale, scale_model, scale_port, scale_baud, scale_format, scale_query, scale_tare_cmd, scale_zero_cmd, scale_connection, scale_stop_bits, scale_flow, scale_usb) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [req.user!.branchId, b.name, b.ip, b.scaleOn, b.scaleModel, b.scalePort, b.scaleBaud, b.scaleFormat, b.scaleQuery, b.scaleTare, b.scaleZero, b.scaleConnection, b.scaleStopBits, b.scaleFlow, b.scaleUsb]);
  return res.json({ id: r.insertId });
});
router.put('/terminals/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = termBody(req.body); if (!b.name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  await pool.execute('UPDATE terminals SET name = ?, ip_address = ?, is_active = ?, is_scale = ?, scale_model = ?, scale_port = ?, scale_baud = ?, scale_format = ?, scale_query = ?, scale_tare_cmd = ?, scale_zero_cmd = ?, scale_connection = ?, scale_stop_bits = ?, scale_flow = ?, scale_usb = ? WHERE id = ? AND branch_id = ?',
    [b.name, b.ip, req.body?.isActive === false ? 0 : 1, b.scaleOn, b.scaleModel, b.scalePort, b.scaleBaud, b.scaleFormat, b.scaleQuery, b.scaleTare, b.scaleZero, b.scaleConnection, b.scaleStopBits, b.scaleFlow, b.scaleUsb, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});
// PUT /api/printers/terminals/:id/map { map: { [functionId]: printerIds[] } } — id 0 = the defaults. Replaces the terminal's settings.
router.put('/terminals/:id/map', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const tid = Number(req.params.id) || null; const branchId = req.user!.branchId;
  if (tid) { const [ok]: any = await pool.execute('SELECT id FROM terminals WHERE id = ? AND branch_id = ?', [tid, branchId]); if (!ok.length) return res.status(404).json({ code: 'NOT_FOUND' }); }
  const [fns]: any = await pool.execute('SELECT id FROM print_functions WHERE branch_id = ?', [branchId]); const okF = new Set(fns.map((x: any) => x.id));
  const [prs]: any = await pool.execute('SELECT id FROM printers WHERE branch_id = ?', [branchId]); const okP = new Set(prs.map((x: any) => x.id));
  const map = req.body?.map && typeof req.body.map === 'object' ? req.body.map : {};
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (okF.size) await conn.query(`DELETE FROM function_printers WHERE function_id IN (?) AND ${tid ? 'terminal_id = ?' : 'terminal_id IS NULL'}`, tid ? [[...okF], tid] : [[...okF]]);
    for (const [fk, list] of Object.entries(map)) {
      const fid = Number(fk); if (!okF.has(fid) || !Array.isArray(list)) continue;
      let o = 0; for (const pid of (list as any[]).map(Number)) if (okP.has(pid)) await conn.execute('INSERT INTO function_printers (function_id, terminal_id, printer_id, sort_order) VALUES (?,?,?,?)', [fid, tid, pid, o++]);
    }
    await conn.commit(); return res.json({ success: true });
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
});

async function saveFunction(req: AuthRequest, res: Response, id: number | null) {
  const b = req.body || {}; const name = String(b.name ?? '').trim().slice(0, 100);
  if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const second = b.nameSecondary ? String(b.nameSecondary).trim().slice(0, 100) : null;
    if (id === null) { const [r]: any = await conn.execute('INSERT INTO print_functions (branch_id, name, name_secondary, is_default, is_active, sort_order) VALUES (?,?,?,?,?,?)', [req.user!.branchId, name, second, b.isDefault ? 1 : 0, b.isActive === false ? 0 : 1, Number(b.sortOrder) || 0]); id = r.insertId; }
    else {
      const [r]: any = await conn.execute('UPDATE print_functions SET name=?, name_secondary=?, is_default=?, is_active=?, sort_order=? WHERE id=? AND branch_id=?', [name, second, b.isDefault ? 1 : 0, b.isActive === false ? 0 : 1, Number(b.sortOrder) || 0, id, req.user!.branchId]);
      if (!r.affectedRows) { await conn.rollback(); return res.status(404).json({ code: 'NOT_FOUND' }); }
    }
    if (Array.isArray(b.mappings)) {
      const [prs]: any = await conn.execute('SELECT id FROM printers WHERE branch_id = ?', [req.user!.branchId]); const okP = new Set(prs.map((x: any) => x.id));
      const [trs]: any = await conn.execute('SELECT id FROM terminals WHERE branch_id = ?', [req.user!.branchId]); const okT = new Set(trs.map((x: any) => x.id));
      await conn.execute('DELETE FROM function_printers WHERE function_id = ?', [id]);
      for (const m of b.mappings) {
        const t = m?.terminalId == null ? null : Number(m.terminalId);
        if (t !== null && !okT.has(t)) continue;
        let o = 0; for (const pid of (Array.isArray(m?.printerIds) ? m.printerIds : []).map(Number)) if (okP.has(pid)) await conn.execute('INSERT INTO function_printers (function_id, terminal_id, printer_id, sort_order) VALUES (?,?,?,?)', [id, t, pid, o++]);
      }
    }
    await conn.commit();
    return res.json({ id });
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
router.post('/functions', authenticate, MGR, (req: AuthRequest, res: Response) => saveFunction(req, res, null));
router.put('/functions/:id', authenticate, MGR, (req: AuthRequest, res: Response) => saveFunction(req, res, Number(req.params.id)));
router.delete('/functions/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE print_functions SET is_active = 0 WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

// GET /api/printers — printers (= KDS tabs / paper printers) for the editors (managers also see switched-off ones with ?all=1)
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const all = req.query.all === '1' && ['admin', 'manager'].includes(req.user!.role);
  const [rows]: any = await pool.execute(`SELECT * FROM printers WHERE branch_id = ? ${all ? '' : 'AND is_active = 1'} ORDER BY sort_order, id`, [req.user!.branchId]);
  return res.json(rows.map(map));
});

function parse(b: any) {
  const name = String(b?.name ?? '').trim().slice(0, 100);
  const kind = b?.kind === 'network' ? 'network' : 'kds';
  const address = kind === 'network' ? String(b?.address ?? '').trim().slice(0, 100) || null : null;
  if (!name) return null;
  const dots = [384, 512, 576, 640].includes(Number(b?.paperDots)) ? Number(b.paperDots) : 576;
  const lang = ['he', 'en', 'ar', 'ru'].includes(String(b?.lang)) ? String(b.lang) : null;
  const days = b?.clearAfterDays === undefined || b?.clearAfterDays === '' ? 1 : Math.min(365, Math.max(0, Math.floor(Number(b.clearAfterDays)) || 0));
  return { name, kind, address, dots, lang, days, def: b?.isDefault ? 1 : 0, active: b?.isActive === false ? 0 : 1, sort: Number(b?.sortOrder) || 0 };
}

router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = parse(req.body); if (!d) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const [r]: any = await pool.execute('INSERT INTO printers (branch_id, name, kind, address, paper_dots, lang, clear_after_days, is_default, is_active, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)', [req.user!.branchId, d.name, d.kind, d.address, d.dots, d.lang, d.days, d.def, d.active, d.sort]);
  return res.status(201).json({ id: r.insertId });
});

router.put('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = parse(req.body); if (!d) return res.status(400).json({ code: 'NAME_REQUIRED' });
  await pool.execute('UPDATE printers SET name=?, kind=?, address=?, paper_dots=?, lang=?, clear_after_days=?, is_default=?, is_active=?, sort_order=? WHERE id=? AND branch_id=?', [d.name, d.kind, d.address, d.dots, d.lang, d.days, d.def, d.active, d.sort, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

// POST /api/printers/:id/test — print a test bon (Hebrew / Arabic / Russian / English) on a network printer
router.post('/:id/test', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [r]: any = await pool.execute("SELECT name, address, paper_dots, lang FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network'", [req.params.id, req.user!.branchId]);
  if (!r.length || !r[0].address) return res.status(400).json({ code: 'NOT_A_NETWORK_PRINTER' });
  try { await printTest(r[0].name, r[0].address, r[0].paper_dots || 576, r[0].lang); return res.json({ success: true }); }
  catch (e: any) { return res.status(502).json({ code: 'PRINT_FAILED', error: e.message }); }
});

// a station is only switched off: its old tickets stay readable
router.delete('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE printers SET is_active = 0 WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
