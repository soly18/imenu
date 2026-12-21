import { cleanCourse } from '../services/courses';
import { PIZZA_PRICING } from '../services/pizza';
import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { vatRateAt, effectiveRate, shareIn } from '../services/vat';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import fs from 'fs';
import path from 'path';
import { MENU_IMG_DIR, UPLOAD_DIR } from '../uploads';
import { searchWebImages, fetchWebImage, listWebSources } from '../webImages';

const router = Router();

// GET /api/menu/groups
const isEditor = (req: AuthRequest) => ['admin', 'manager'].includes(req.user!.role);

router.get('/groups', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT id, name_primary AS namePrimary, name_secondary AS nameSecondary, name_ar AS nameAr, name_ru AS nameRu,
            sort_order AS sortOrder, color, image_url AS imageUrl, icon, is_active AS isActive, vat_share AS vatShare, parent_id AS parentId,
            (SELECT COUNT(*) FROM menu_items mi WHERE mi.group_id = menu_groups.id AND mi.is_active = 1) AS itemCount,
            (SELECT GROUP_CONCAT(gp.function_id) FROM group_print_functions gp WHERE gp.group_id = menu_groups.id) AS functionIds
     FROM menu_groups WHERE branch_id = ? ORDER BY sort_order, id`,
    [req.user!.branchId]
  );
  if (isEditor(req) && req.query.all) return res.json(rows);
  // the POS only sees active groups, and a sub-group disappears together with a hidden parent
  const by = new Map<number, any>(rows.map((r: any) => [r.id, r]));
  const live = (r: any): boolean => { for (let c = r, n = 0; c; c = c.parentId ? by.get(c.parentId) : undefined, n++) { if (!c.isActive || n > 20) return false; } return true; };
  return res.json(rows.filter(live));
});

// GET /api/menu/items?groupId=X
router.get('/items', authenticate, async (req: AuthRequest, res: Response) => {
  const { groupId, barcode } = req.query;
  const params: any[] = [req.user!.branchId];
  let where = `mg.branch_id = ?${isEditor(req) && req.query.all ? '' : ' AND mi.is_active = 1'}`;
  if (groupId) { where += ' AND mi.group_id = ?'; params.push(groupId); }
  if (barcode) { where += ' AND mi.barcode = ?'; params.push(String(barcode).trim()); }       // the barcode reader: the exact code of one item

  const [rows] = await pool.execute(
    `SELECT mi.id, mi.group_id AS groupId, mi.code, mi.name_primary AS namePrimary,
            mi.name_secondary AS nameSecondary, mi.name_ar AS nameAr, mi.name_ru AS nameRu, mi.price, mi.price_takeaway AS priceTakeaway,
            mi.vat_share AS vatShare,
            EXISTS (SELECT 1 FROM item_choice_groups ig JOIN choice_groups cg ON cg.id = ig.group_id WHERE ig.item_id = mi.id AND cg.is_active = 1) AS hasChoices,
            (SELECT GROUP_CONCAT(ig.group_id) FROM item_choice_groups ig WHERE ig.item_id = mi.id) AS choiceGroupIds,
            (SELECT GROUP_CONCAT(ip.function_id) FROM item_print_functions ip WHERE ip.item_id = mi.id) AS functionIds,
            mi.is_combo AS isCombo, mi.is_pizza AS isPizza, mi.pizza_slices AS pizzaSlices, mi.pizza_pricing AS pizzaPricing,
            mi.weight_item AS weightItem, mi.weight_per100 AS weightPer100, mi.allow_tare AS allowTare, mi.course, mi.barcode, mi.image_url AS imageUrl, mi.image_pop AS imagePop, mi.icon, mi.is_active AS isActive, mi.sort_order AS sortOrder
     FROM menu_items mi
     JOIN menu_groups mg ON mg.id = mi.group_id
     WHERE ${where}
     ORDER BY mi.sort_order, mi.name_primary`,
    params
  );
  const rate = await vatRateAt(req.user!.branchId);
  return res.json((rows as any[]).map((r) => ({ ...r, vatShare: Number(r.vatShare), vatPercent: effectiveRate(rate, Number(r.vatShare)), hasChoices: !!r.hasChoices, weightItem: !!r.weightItem, weightPer100: !!r.weightPer100, imagePop: !!r.imagePop, isPizza: !!r.isPizza, pizzaSlices: r.isPizza ? Number(r.pizzaSlices) || 8 : null, pizzaPricing: r.pizzaPricing || 'proportional' })));
});

// GET /api/menu/items/:id/choices  → option groups of the item, each with its options
router.get('/items/:id/choices', authenticate, async (req: AuthRequest, res: Response) => {
  const [groups]: any = await pool.execute(
    `SELECT cg.id, cg.name_primary AS namePrimary, cg.name_secondary AS nameSecondary, cg.name_ar AS nameAr, cg.name_ru AS nameRu,
            cg.is_mandatory AS isMandatory, cg.max_allowed AS maxAllowed
       FROM item_choice_groups ig JOIN choice_groups cg ON cg.id = ig.group_id
      WHERE ig.item_id = ? AND cg.is_active = 1 AND cg.branch_id = ? ORDER BY ig.sort_order, cg.sort_order, cg.id`,
    [req.params.id, req.user!.branchId]);
  return res.json(await withOptions(groups, false));
});

async function withOptions(groups: any[], includeInactive: boolean) {
  if (!groups.length) return groups;
  const [opts]: any = await pool.query(
    `SELECT id, group_id AS groupId, name_primary AS namePrimary, name_secondary AS nameSecondary, name_ar AS nameAr, name_ru AS nameRu,
            extra_price AS extraPrice, price_half AS priceHalf, price_quarter AS priceQuarter, topping, image_url AS imageUrl, icon, is_active AS isActive,
            (SELECT GROUP_CONCAT(cp.function_id) FROM option_print_functions cp WHERE cp.option_id = choice_options.id) AS functionIds
       FROM choice_options WHERE group_id IN (?) ${includeInactive ? '' : 'AND is_active = 1'} ORDER BY sort_order, id`, [groups.map((g) => g.id)]);
  for (const g of groups) { g.isMandatory = !!g.isMandatory; g.options = opts.filter((o: any) => o.groupId === g.id).map((o: any) => ({ ...o, extraPrice: Number(o.extraPrice), priceHalf: o.priceHalf == null ? null : Number(o.priceHalf), priceQuarter: o.priceQuarter == null ? null : Number(o.priceQuarter), isActive: !!o.isActive })); }
  return groups;
}

// GET /api/menu/choice-groups  (back office)
router.get('/choice-groups', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [groups]: any = await pool.execute(
    `SELECT cg.id, cg.name_primary AS namePrimary, cg.name_secondary AS nameSecondary, cg.name_ar AS nameAr, cg.name_ru AS nameRu,
            cg.is_mandatory AS isMandatory, cg.max_allowed AS maxAllowed, cg.is_active AS isActive,
            (SELECT COUNT(*) FROM item_choice_groups ig WHERE ig.group_id = cg.id) AS itemCount,
            (SELECT GROUP_CONCAT(ig.item_id) FROM item_choice_groups ig WHERE ig.group_id = cg.id) AS itemIds
       FROM choice_groups cg WHERE cg.branch_id = ? ORDER BY cg.sort_order, cg.id`, [req.user!.branchId]);
  for (const g of groups) g.isActive = !!g.isActive;
  return res.json(await withOptions(groups, true));
});

async function saveChoiceGroup(req: AuthRequest, res: Response, id: number | null) {
  const b = req.body || {}; const name = clip(b.namePrimary, 100);
  if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const opts: any[] = Array.isArray(b.options) ? b.options : [];
  for (const o of opts) {
    if (!clip(o.namePrimary, 100)) return res.status(400).json({ code: 'NAME_REQUIRED' });
    const p = Number(o.extraPrice ?? 0); if (!Number.isFinite(p) || p < 0) return res.status(400).json({ code: 'BAD_PRICE' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const max = Math.max(0, Math.floor(Number(b.maxAllowed) || 0));
    if (id === null) {
      const [r]: any = await conn.execute(
        'INSERT INTO choice_groups (branch_id, name_primary, name_secondary, name_ar, name_ru, is_mandatory, max_allowed) VALUES (?,?,?,?,?,?,?)',
        [req.user!.branchId, name, clip(b.nameSecondary, 100), clip(b.nameAr, 200), clip(b.nameRu, 200), b.isMandatory ? 1 : 0, max]);
      id = r.insertId as number;
    } else {
      const [r]: any = await conn.execute(
        'UPDATE choice_groups SET name_primary=?, name_secondary=?, name_ar=?, name_ru=?, is_mandatory=?, max_allowed=?, is_active=? WHERE id=? AND branch_id=?',
        [name, clip(b.nameSecondary, 100), clip(b.nameAr, 200), clip(b.nameRu, 200), b.isMandatory ? 1 : 0, max, b.isActive === false ? 0 : 1, id, req.user!.branchId]);
      if (!r.affectedRows) { await conn.rollback(); return res.status(404).json({ code: 'NOT_FOUND' }); }
    }
    // options: update the ones sent, add new ones, hide (never delete) the ones left out — old orders still point to them
    const keep: number[] = [];
    let order = 0;
    for (const o of opts) {
      const vals = [clip(o.namePrimary, 100), clip(o.nameSecondary, 100), clip(o.nameAr, 200), clip(o.nameRu, 200), Number(o.extraPrice) || 0, order++, o.isActive === false ? 0 : 1, iconOf(o.icon), money(o.priceHalf), money(o.priceQuarter), clip(o.topping, 30)];
      let oid: number;
      if (o.id) {
        const [r]: any = await conn.execute('UPDATE choice_options SET name_primary=?, name_secondary=?, name_ar=?, name_ru=?, extra_price=?, sort_order=?, is_active=?, icon=?, price_half=?, price_quarter=?, topping=? WHERE id=? AND group_id=?', [...vals, o.id, id]);
        if (!r.affectedRows) continue;
        oid = Number(o.id);
      } else {
        const [r]: any = await conn.execute('INSERT INTO choice_options (name_primary, name_secondary, name_ar, name_ru, extra_price, sort_order, is_active, icon, price_half, price_quarter, topping, group_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [...vals, id]);
        oid = r.insertId;
      }
      keep.push(oid);
      await setRouting(conn, 'option_print_functions', 'option_id', oid, o.functionIds, req.user!.branchId);
      // picture: a new one (data URL), removal (removeImage), or unchanged
      const m = IMG_RE.exec(String(o.imageData || ''));
      if (m || o.removeImage) {
        const [[cur]]: any = await conn.execute('SELECT image_url FROM choice_options WHERE id = ?', [oid]);
        let url: string | null = null;
        if (m) {
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 1_500_000) { await conn.rollback(); return res.status(413).json({ code: 'IMAGE_TOO_BIG' }); }
          const file = `o-${oid}-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
          fs.writeFileSync(path.join(MENU_IMG_DIR, file), buf); url = `/uploads/menu/${file}`;
        }
        removePicture(cur?.image_url);
        await conn.execute('UPDATE choice_options SET image_url = ? WHERE id = ?', [url, oid]);
      }
    }
    await conn.query('UPDATE choice_options SET is_active = 0 WHERE group_id = ?' + (keep.length ? ' AND id NOT IN (?)' : ''), keep.length ? [id, keep] : [id]);
    // optional: which items offer this group (only when the client sends the list)
    if (Array.isArray(b.itemIds)) {
      const want: number[] = b.itemIds.map(Number).filter(Number.isInteger);
      let ok: number[] = [];
      if (want.length) { const [r]: any = await conn.query('SELECT mi.id FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mi.id IN (?) AND mg.branch_id = ?', [want, req.user!.branchId]); ok = r.map((x: any) => x.id); }
      await conn.query('DELETE FROM item_choice_groups WHERE group_id = ?' + (ok.length ? ' AND item_id NOT IN (?)' : ''), ok.length ? [id, ok] : [id]);
      for (const it of ok) await conn.execute('INSERT IGNORE INTO item_choice_groups (item_id, group_id) VALUES (?, ?)', [it, id]);
    }
    await conn.commit();
    return res.json({ id });
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
router.post('/choice-groups', authenticate, requireRole('admin', 'manager'), (req: AuthRequest, res: Response) => saveChoiceGroup(req, res, null));
router.put('/choice-groups/:id', authenticate, requireRole('admin', 'manager'), (req: AuthRequest, res: Response) => saveChoiceGroup(req, res, Number(req.params.id)));

// PUT /api/menu/items/:id/choice-groups  { groupIds: [..] }  → which option groups this item offers
router.put('/items/:id/choice-groups', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const ids: number[] = (Array.isArray(req.body?.groupIds) ? req.body.groupIds : []).map(Number).filter(Number.isInteger);
  const [own]: any = await pool.execute('SELECT mi.id FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mi.id = ? AND mg.branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!own.length) return res.status(404).json({ code: 'NOT_FOUND' });
  let valid: number[] = [];
  if (ids.length) { const [g]: any = await pool.query('SELECT id FROM choice_groups WHERE id IN (?) AND branch_id = ?', [ids, req.user!.branchId]); valid = g.map((x: any) => x.id); }
  await pool.execute('DELETE FROM item_choice_groups WHERE item_id = ?', [req.params.id]);
  let n = 0; for (const gid of valid) await pool.execute('INSERT INTO item_choice_groups (item_id, group_id, sort_order) VALUES (?,?,?)', [req.params.id, gid, n++]);
  return res.json({ success: true });
});

/** Replaces which printers an item / add-on is sent to (only printers of this branch count). */
async function setRouting(db: any, table: 'item_print_functions' | 'option_print_functions' | 'group_print_functions', col: 'item_id' | 'option_id' | 'group_id', id: number, functionIds: any, branchId: number) {
  if (!Array.isArray(functionIds)) return;
  const want = functionIds.map(Number).filter(Number.isInteger);
  let ok: number[] = [];
  if (want.length) { const [r]: any = await db.query('SELECT id FROM print_functions WHERE id IN (?) AND branch_id = ?', [want, branchId]); ok = r.map((x: any) => x.id); }
  await db.execute(`DELETE FROM ${table} WHERE ${col} = ?`, [id]);
  for (const fid of ok) await db.execute(`INSERT INTO ${table} (${col}, function_id) VALUES (?, ?)`, [id, fid]);
}
const money = (v: any) => (v === '' || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));
const pizzaSlicesOf = (v: any) => Math.max(2, Math.min(16, Math.round(Number(v) || 8)));
const pricingOf = (v: any) => (PIZZA_PRICING.includes(String(v)) ? String(v) : 'proportional');
const clip = (v: any, n: number) => { const t = String(v ?? '').trim().slice(0, n); return t || null; };
const ICONS = new Set(['utensils', 'pizza', 'salad', 'soup', 'sandwich', 'fish', 'beef', 'drumstick', 'egg', 'cake', 'ice-cream', 'cookie',
  'coffee', 'cup-soda', 'wine', 'beer', 'glass-water', 'martini', 'baby', 'leaf', 'flame', 'star', 'gift', 'package']);
const iconOf = (v: any) => (ICONS.has(String(v)) ? String(v) : null);
const colorOf = (v: any) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : null);


// a group may sit under another group (Alcohol → Vodka, Gin…). Returns the parent id to store, or an error code.
async function parentFor(branchId: number, selfId: number | null, raw: any): Promise<{ id: number | null } | { error: string }> {
  const pid = Number(raw) || 0;
  if (!pid) return { id: null };
  if (selfId && pid === selfId) return { error: 'PARENT_SELF' };
  const [rows]: any = await pool.execute('SELECT id, parent_id AS parentId FROM menu_groups WHERE branch_id = ?', [branchId]);
  const up = new Map<number, number | null>(rows.map((r: any) => [r.id, r.parentId]));
  if (!up.has(pid)) return { error: 'PARENT_NOT_FOUND' };
  for (let cur: number | null | undefined = pid, n = 0; cur && n < 20; cur = up.get(cur), n++) if (selfId && cur === selfId) return { error: 'PARENT_CYCLE' };
  return { id: pid };
}

// POST /api/menu/groups  (back office)
router.post('/groups', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const name = clip(b.namePrimary, 100);
  if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const par = await parentFor(req.user!.branchId, null, b.parentId);
  if ('error' in par) return res.status(400).json({ code: par.error });
  const [r]: any = await pool.execute(
    `INSERT INTO menu_groups (branch_id, name_primary, name_secondary, name_ar, name_ru, color, icon, sort_order, vat_share, parent_id) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [req.user!.branchId, name, clip(b.nameSecondary, 100), clip(b.nameAr, 200), clip(b.nameRu, 200), colorOf(b.color), iconOf(b.icon), Number(b.sortOrder) || 0, shareIn(b.vatShare), par.id]);
  await setRouting(pool, 'group_print_functions', 'group_id', r.insertId, b.functionIds, req.user!.branchId);
  return res.status(201).json({ id: r.insertId });
});

// PUT /api/menu/groups/:id
router.put('/groups/:id', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const name = clip(b.namePrimary, 100);
  if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const par = await parentFor(req.user!.branchId, Number(req.params.id), b.parentId);
  if ('error' in par) return res.status(400).json({ code: par.error });
  await pool.execute(
    `UPDATE menu_groups SET name_primary=?, name_secondary=?, name_ar=?, name_ru=?, color=?, icon=?, sort_order=?, vat_share=?, parent_id=?, is_active=? WHERE id=? AND branch_id=?`,
    [name, clip(b.nameSecondary, 100), clip(b.nameAr, 200), clip(b.nameRu, 200), colorOf(b.color), iconOf(b.icon), Number(b.sortOrder) || 0, shareIn(b.vatShare), par.id,
     b.isActive === false ? 0 : 1, req.params.id, req.user!.branchId]);
  const [ownG]: any = await pool.execute('SELECT 1 FROM menu_groups WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (ownG.length) await setRouting(pool, 'group_print_functions', 'group_id', Number(req.params.id), b.functionIds, req.user!.branchId);
  return res.json({ success: true });
});

// POST /api/menu/groups/:id/apply-vat — every dish of the group gets the group's VAT share
router.post('/groups/:id/apply-vat', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [g]: any = await pool.execute('SELECT vat_share AS s FROM menu_groups WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!g.length) return res.status(404).json({ code: 'NOT_FOUND' });
  if (g[0].s == null) return res.status(400).json({ code: 'NO_VAT_SHARE' });
  const share = Number(g[0].s), pct = effectiveRate(await vatRateAt(req.user!.branchId), share);
  const [r]: any = await pool.execute('UPDATE menu_items SET vat_share = ?, vat_rate = ? WHERE group_id = ?', [share, pct, req.params.id]);
  return res.json({ items: r.affectedRows, share });
});

// POST /api/menu/groups/:id/apply-printers — every dish of the group is sent to the group's stations (replaces what each dish had)
router.post('/groups/:id/apply-printers', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [g]: any = await pool.execute('SELECT id FROM menu_groups WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!g.length) return res.status(404).json({ code: 'NOT_FOUND' });
  const [items]: any = await pool.execute('SELECT id FROM menu_items WHERE group_id = ?', [req.params.id]);
  const [ps]: any = await pool.execute('SELECT gp.function_id AS id FROM group_print_functions gp JOIN print_functions p ON p.id = gp.function_id WHERE gp.group_id = ? AND p.is_active = 1', [req.params.id]);
  for (const it of items) {
    await pool.execute('DELETE FROM item_print_functions WHERE item_id = ?', [it.id]);
    for (const p of ps) await pool.execute('INSERT INTO item_print_functions (item_id, function_id) VALUES (?, ?)', [it.id, p.id]);
  }
  return res.json({ success: true, items: items.length, printers: ps.length });
});

/** Another dish of this branch already has this barcode (the reader could not tell them apart). */
async function barcodeTaken(branchId: number, code: string | null, exceptId?: number) {
  if (!code) return false;
  const [r]: any = await pool.execute('SELECT mi.id FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mg.branch_id = ? AND mi.barcode = ? AND mi.id <> ? LIMIT 1', [branchId, code, exceptId ?? 0]);
  return r.length > 0;
}

// POST /api/menu/items  (back office)
router.post('/items', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const name = clip(b.namePrimary, 100); const price = Number(b.price);
  if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  if (!Number.isFinite(price) || price < 0) return res.status(400).json({ code: 'BAD_PRICE' });
  const [g]: any = await pool.execute('SELECT id FROM menu_groups WHERE id = ? AND branch_id = ?', [b.groupId, req.user!.branchId]);
  if (!g.length) return res.status(400).json({ code: 'BAD_GROUP' });
  if (await barcodeTaken(req.user!.branchId, clip(b.barcode, 100))) return res.status(409).json({ code: 'DUPLICATE_BARCODE' });
  const code = clip(b.code, 30) || `N${Date.now().toString(36).toUpperCase()}`;
  const [[gs]]: any = await pool.execute('SELECT vat_share AS s FROM menu_groups WHERE id = ? AND branch_id = ?', [b.groupId, req.user!.branchId]);
  const share = shareIn(b.vatShare) ?? (gs?.s != null ? Number(gs.s) : 100);       // a new dish starts with its group's VAT share
  const pct = effectiveRate(await vatRateAt(req.user!.branchId), share);
  const [r]: any = await pool.execute(
    `INSERT INTO menu_items (group_id, code, name_primary, name_secondary, name_ar, name_ru, price, price_takeaway, vat_share, vat_rate, barcode, icon, sort_order, is_pizza, pizza_slices, pizza_pricing, weight_item, weight_per100, allow_tare, course)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [b.groupId, code, name, clip(b.nameSecondary, 100), clip(b.nameAr, 200), clip(b.nameRu, 200), price,
     b.priceTakeaway === '' || b.priceTakeaway == null ? null : Number(b.priceTakeaway), share, pct, clip(b.barcode, 100), iconOf(b.icon), Number(b.sortOrder) || 0, b.isPizza ? 1 : 0, b.isPizza ? pizzaSlicesOf(b.pizzaSlices) : null, pricingOf(b.pizzaPricing), b.weightItem && !b.isPizza ? 1 : 0, b.weightItem && !b.isPizza && b.weightPer100 ? 1 : 0, b.allowTare === false ? 0 : 1, cleanCourse(b.course)]);
  if (Array.isArray(b.functionIds)) await setRouting(pool, 'item_print_functions', 'item_id', r.insertId, b.functionIds, req.user!.branchId);
  else await pool.execute('INSERT INTO item_print_functions (item_id, function_id) SELECT ?, gp.function_id FROM group_print_functions gp JOIN print_functions p ON p.id = gp.function_id WHERE gp.group_id = ? AND p.is_active = 1', [r.insertId, b.groupId]);   // a new dish starts with its group's stations
  return res.status(201).json({ id: r.insertId });
});

// PUT /api/menu/items/:id
router.put('/items/:id', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const name = clip(b.namePrimary, 100); const price = Number(b.price);
  if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  if (!Number.isFinite(price) || price < 0) return res.status(400).json({ code: 'BAD_PRICE' });
  if (await barcodeTaken(req.user!.branchId, clip(b.barcode, 100), Number(req.params.id))) return res.status(409).json({ code: 'DUPLICATE_BARCODE' });
  await pool.execute(
    `UPDATE menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id AND mg.branch_id = ?
        SET mi.group_id = COALESCE(?, mi.group_id), mi.name_primary=?, mi.name_secondary=?, mi.name_ar=?, mi.name_ru=?, mi.price=?, mi.price_takeaway=?,
            mi.vat_share=COALESCE(?, mi.vat_share), mi.vat_rate=COALESCE(?, mi.vat_rate), mi.barcode=?, mi.icon=?, mi.is_active=?, mi.sort_order=?, mi.is_pizza=COALESCE(?, mi.is_pizza), mi.pizza_slices=?, mi.pizza_pricing=COALESCE(?, mi.pizza_pricing), mi.weight_item=COALESCE(?, mi.weight_item), mi.weight_per100=COALESCE(?, mi.weight_per100), mi.allow_tare=COALESCE(?, mi.allow_tare), mi.course=?, mi.legacy_locked=1, mi.updated_at=NOW()
      WHERE mi.id = ?`,
    [req.user!.branchId, b.groupId || null, name, clip(b.nameSecondary, 100), clip(b.nameAr, 200), clip(b.nameRu, 200), price,
     b.priceTakeaway === '' || b.priceTakeaway == null ? null : Number(b.priceTakeaway), shareIn(b.vatShare), shareIn(b.vatShare) == null ? null : effectiveRate(await vatRateAt(req.user!.branchId), shareIn(b.vatShare)!),
     clip(b.barcode, 100), iconOf(b.icon), b.isActive === false ? 0 : 1, Number(b.sortOrder) || 0,
     b.isPizza === undefined ? null : (b.isPizza ? 1 : 0), b.isPizza ? pizzaSlicesOf(b.pizzaSlices) : null, b.isPizza ? pricingOf(b.pizzaPricing) : null, b.weightItem === undefined ? null : (b.weightItem && !b.isPizza ? 1 : 0), b.weightPer100 === undefined ? null : (b.weightPer100 ? 1 : 0), b.allowTare === undefined ? null : (b.allowTare ? 1 : 0), cleanCourse(b.course), req.params.id]);
  const [own]: any = await pool.execute('SELECT 1 FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mi.id = ? AND mg.branch_id = ?', [req.params.id, req.user!.branchId]);
  if (own.length) await setRouting(pool, 'item_print_functions', 'item_id', Number(req.params.id), b.functionIds, req.user!.branchId);
  return res.json({ success: true });
});

// Pictures: the browser resizes the photo (max 640 px) and sends it as a data URL.
const IMG_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
async function savePicture(req: AuthRequest, res: Response, table: 'menu_groups' | 'menu_items', kind: 'g' | 'i') {
  const m = IMG_RE.exec(String(req.body?.dataUrl || ''));
  if (!m) return res.status(400).json({ code: 'BAD_IMAGE' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 1_500_000) return res.status(413).json({ code: 'IMAGE_TOO_BIG' });
  const own = table === 'menu_items'
    ? 'SELECT mi.id, mi.image_url FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mi.id = ? AND mg.branch_id = ?'
    : 'SELECT id, image_url FROM menu_groups WHERE id = ? AND branch_id = ?';
  const [rows]: any = await pool.execute(own, [req.params.id, req.user!.branchId]);
  if (!rows.length) return res.status(404).json({ code: 'NOT_FOUND' });
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const file = `${kind}-${req.params.id}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(MENU_IMG_DIR, file), buf);
  removePicture(rows[0].image_url);
  const url = `/uploads/menu/${file}`;
  await pool.execute(`UPDATE ${table} SET image_url = ?${table === 'menu_items' ? ', image_pop = ' + (req.body?.pop ? 1 : 0) : ''} WHERE id = ?`, [url, req.params.id]);
  return res.json({ imageUrl: url });
}
function removePicture(url?: string | null) {
  if (!url || !url.startsWith('/uploads/menu/')) return;
  const f = path.join(UPLOAD_DIR, url.replace('/uploads/', ''));
  if (f.startsWith(MENU_IMG_DIR)) fs.rm(f, () => {});
}
async function clearPicture(req: AuthRequest, res: Response, table: 'menu_groups' | 'menu_items') {
  const [rows]: any = await pool.execute(`SELECT image_url FROM ${table} WHERE id = ?`, [req.params.id]);
  if (rows.length) { removePicture(rows[0].image_url); await pool.execute(`UPDATE ${table} SET image_url = NULL${table === 'menu_items' ? ', image_pop = 0' : ''} WHERE id = ?`, [req.params.id]); }
  return res.json({ success: true });
}
// GET /api/menu/web-images?q=pizza — pictures from the web to choose from (back office)
router.get('/web-images', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  if (!q) return res.json([]);
  try { return res.json(await searchWebImages(q, String(req.query.source || 'openverse'))); }
  catch (e: any) {
    if (e?.message === 'NO_KEY' || e?.message === 'BAD_SOURCE') return res.status(400).json({ code: e.message });
    return res.status(502).json({ code: 'SEARCH_FAILED', detail: String(e?.message || e) });
  }
});
// GET /api/menu/web-sources — which free picture / icon sites can be searched (keyed ones need a free key in .env)
router.get('/web-sources', authenticate, requireRole('admin', 'manager'), (_req: AuthRequest, res: Response) => res.json(listWebSources()));

// POST /api/menu/web-image { url } — the server downloads the picture (so the browser has no cross-site problems) and returns it as a data URL;
// the back office then resizes / cuts it out and saves it into the pictures folder (UPLOAD_DIR) through the normal upload.
router.post('/web-image', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  try {
    const { mime, buf } = await fetchWebImage(String(req.body?.url ?? ''));
    return res.json({ dataUrl: `data:${mime};base64,${buf.toString('base64')}` });
  } catch (e: any) {
    const code = ['BAD_URL', 'BLOCKED', 'NOT_IMAGE', 'TOO_BIG'].includes(e?.message) ? e.message : 'FETCH_FAILED';
    return res.status(code === 'FETCH_FAILED' ? 502 : 400).json({ code });
  }
});

// PUT /api/menu/items/:id/pop { pop: boolean } — switch the pop-out style of an item's existing picture
// PUT /api/menu/items/:id/price { price } — a quick price change (long-press on the POS item box). It is the menu price from now on:
// lines already in orders keep the price they were added with. The item counts as edited in the new system, so the sync from the old database leaves it alone.
router.put('/items/:id/price', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const price = Math.round(Number(req.body?.price) * 100) / 100;
  if (!Number.isFinite(price) || price < 0 || price >= 100000) return res.status(400).json({ code: 'BAD_PRICE' });
  const [r]: any = await pool.execute(
    `UPDATE menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id AND mg.branch_id = ? SET mi.price = ?, mi.legacy_locked = 1, mi.updated_at = NOW() WHERE mi.id = ?`,
    [req.user!.branchId, price, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ code: 'NOT_FOUND' });
  return res.json({ success: true, price });
});

router.put('/items/:id/pop', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id SET mi.image_pop = ? WHERE mi.id = ? AND mg.branch_id = ?', [req.body?.pop ? 1 : 0, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});
router.post('/groups/:id/image', authenticate, requireRole('admin', 'manager'), (req: AuthRequest, res: Response) => savePicture(req, res, 'menu_groups', 'g'));
router.post('/items/:id/image', authenticate, requireRole('admin', 'manager'), (req: AuthRequest, res: Response) => savePicture(req, res, 'menu_items', 'i'));
router.delete('/groups/:id/image', authenticate, requireRole('admin', 'manager'), (req: AuthRequest, res: Response) => clearPicture(req, res, 'menu_groups'));
router.delete('/items/:id/image', authenticate, requireRole('admin', 'manager'), (req: AuthRequest, res: Response) => clearPicture(req, res, 'menu_items'));

export default router;
