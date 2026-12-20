import { vatRateAt } from '../services/vat';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';
import { MENU_IMG_DIR } from '../uploads';
import { localToUtc } from '../services/shabbatTimes';
import type { LegacyQuery } from './legacyDb';
import type { LegacyProfile } from './profile';

type Db = { execute: (sql: string, p?: any[]) => Promise<any> };

export interface EntityReport {
  entity: string;
  source?: string;                     // legacy table used
  columns?: Record<string, string>;    // new field -> legacy column used
  found: number; created: number; updated: number; deactivated: number; skipped: number;
  notes: string[];
  samples: Record<string, any>[];      // first rows as they will look in the new system
}
export interface ImportReport {
  startedAt: string; dryRun: boolean; signature: string;
  ok: boolean; entities: EntityReport[];
}

// ── column detection ────────────────────────────────────────────────────────
// The legacy schema is only partly known, so each field lists the column names it may have had.
// Names seen in the Delphi sources come first (EmployeeID, empPrimeLang, zoneID, OrdersPrice, ...).
// If a REQUIRED column cannot be found the entity is skipped and reported: nothing is guessed.
const TABLES = {
  zones:     ['zones'],
  tables:    ['storetables', 'store_tables', 'tables'],
  groups:    ['itemsgroups', 'itemgroups', 'item_groups', 'groups', 'itemcategories', 'categories', 'menugroups'],
  items:     ['items'],
  employees: ['employees'],
};
const COLS = {
  zones:     { id: ['zoneID', 'id'], name: ['primeLang', 'zoneName', 'name'], active: ['zoneActive'], sort: ['zoneplace'] },
  tables:    { id: ['storeTableID', 'tableID', 'id'], zone: ['zoneID'], label: ['tableNumber', 'tableNum', 'tableName', 'number', 'name', 'primeLang'],
               x: ['tableLeft', 'posX', 'xPos', 'x', 'left'], y: ['tableTop', 'posY', 'yPos', 'y', 'top'], w: ['tableWidth', 'width'], h: ['tableHeight', 'height'],
               seats: ['maxDiners', 'seats', 'capacity', 'diners'], active: ['isActive', 'active'], objType: ['ObjType'] },
  groups:    { id: ['groupID', 'itemGroupID', 'categoryID', 'id'], name: ['GroupprimeLang', 'primeLang', 'groupName', 'name', 'groupPrimeLang'],
               name2: ['GroupsecLang', 'secLang', 'secondLang', 'secondaryLang', 'groupSecondLang'], color: ['groupColor', 'color', 'colour'],
               sort: ['place', 'sortOrder', 'orderBy', 'sort', 'position'], active: ['groupActive', 'active', 'isActive'], image: ['imageName', 'groupImage'], parent: ['parentGroup'] },
  items:     { id: ['itemID', 'id'], group: ['ItemGroupID', 'groupID', 'itemGroupID', 'categoryID'], name: ['primeLang', 'itemName', 'name', 'itemPrimeLang'],
               name2: ['secLang', 'secondLang', 'secondaryLang'], price: ['price', 'OrdersPrice', 'itemPrice'], takeaway: ['takeawayPrice'],
               vat: ['vatShare', 'vatPart', 'vatPercent', 'vatPrc', 'vatRate', 'vat', 'taxRate', 'tvaPercent'], barcode: ['iBarcode', 'barcode', 'barCode'], sort: ['itemPlace', 'sortOrder', 'orderBy', 'sort', 'position'],
               active: ['itemActive', 'active', 'isActive'], image: ['ItemImage', 'imageName', 'itemImageName', 'picture'], color: ['itemColor'], available: ['available'] },
  employees: { id: ['EmployeeID', 'id'], name: ['empPrimeLang', 'empName', 'name'], pin: ['employeeIdent', 'pinCode', 'pin', 'empPassword', 'password', 'empCode', 'code'],
               active: ['EmployeeActive', 'active', 'isActive', 'enabled'], group: ['empGroupID'], mayOrder: ['mayOrder'] },
} as const;

const REQUIRED: Record<string, string[]> = {
  zones: ['id', 'name'], tables: ['id', 'label'], groups: ['id', 'name'], items: ['id', 'name', 'price'], employees: ['id', 'name'],
};

function findTable(profile: LegacyProfile, names: readonly string[]) {
  for (const n of names) { const t = profile.tables.find((x) => x.name.toLowerCase() === n.toLowerCase()); if (t) return t; }
  return undefined;
}
function mapColumns(entity: keyof typeof COLS, cols: string[]) {
  const out: Record<string, string> = {};
  for (const [field, cands] of Object.entries(COLS[entity])) {
    const hit = (cands as readonly string[]).map((c) => cols.find((x) => x.toLowerCase() === c.toLowerCase())).find(Boolean);
    if (hit) out[field] = hit;
  }
  return out;
}
const truthy = (v: any) => v === undefined || v === null || v === '' ? true : !['0', 'false', 'no', 'n'].includes(String(v).toLowerCase());
const num = (v: any) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
const str = (v: any, max = 200) => (v === null || v === undefined ? '' : String(v)).trim().slice(0, max);

class Mapper {
  constructor(private db: Db, private branchId: number, private dry: boolean) {}
  async get(entity: string, legacyId: string): Promise<number | null> {
    const [r]: any = await this.db.execute('SELECT new_id FROM legacy_map WHERE branch_id=? AND entity=? AND legacy_id=?', [this.branchId, entity, legacyId]);
    return r.length ? r[0].new_id : null;
  }
  async set(entity: string, legacyId: string, newId: number) {
    if (this.dry) return;
    await this.db.execute(
      'INSERT INTO legacy_map (branch_id, entity, legacy_id, new_id) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE new_id=VALUES(new_id)',
      [this.branchId, entity, legacyId, newId]);
  }
  async allMapped(entity: string): Promise<{ legacy_id: string; new_id: number }[]> {
    const [r]: any = await this.db.execute('SELECT legacy_id, new_id FROM legacy_map WHERE branch_id=? AND entity=?', [this.branchId, entity]);
    return r;
  }
}

const blank = (entity: string): EntityReport =>
  ({ entity, found: 0, created: 0, updated: 0, deactivated: 0, skipped: 0, notes: [], samples: [] });

/**
 * Imports the master data (floor plan, menu, employees) from the old database.
 * - Never writes to the legacy database (only SELECT).
 * - Repeatable: every imported row is remembered in legacy_map, so a second run updates instead of duplicating.
 * - Only rows that came from the legacy database are ever changed; rows created in the new system are left alone.
 * - dryRun: reads and reports exactly what would happen, writes nothing.
 */
export async function importMasters(opts: {
  q: LegacyQuery; profile: LegacyProfile; db: Db; branchId: number; dryRun: boolean; defaultVat: number;
  imagesDir?: string;     // local copy of the old program's picture folder (see docs/legacy-migration.md)
}): Promise<ImportReport> {
  const { q, profile, db, branchId, dryRun } = opts;
  const map = new Mapper(db, branchId, dryRun);
  const report: ImportReport = { startedAt: new Date().toISOString(), dryRun, signature: profile.signature, ok: true, entities: [] };

  // Reads one legacy table, returning rows + the detected column mapping, or null (reported) if it can't be used.
  const read = async (entity: keyof typeof COLS, label: string) => {
    const r = blank(label); report.entities.push(r);
    const t = findTable(profile, TABLES[entity]);
    if (!t) { r.notes.push(`No legacy table found (looked for: ${TABLES[entity].join(', ')})`); return null; }
    const cols = mapColumns(entity, t.columns.map((c) => c.name));
    const missing = REQUIRED[entity].filter((f) => !cols[f]);
    r.source = t.name; r.columns = cols;
    if (missing.length) { r.notes.push(`Skipped: could not find column(s) for: ${missing.join(', ')}. Columns present: ${t.columns.map((c) => c.name).join(', ')}`); return null; }
    const rows = await q(`SELECT * FROM \`${t.name}\``);
    r.found = rows.length;
    return { r, cols, rows };
  };
  const sample = (r: EntityReport, o: Record<string, any>) => { if (r.samples.length < 5) r.samples.push(o); };
  const deactivateMissing = async (r: EntityReport, entity: string, seen: Set<string>, table: string) => {
    for (const m of await map.allMapped(entity)) {
      if (seen.has(m.legacy_id)) continue;
      r.deactivated++;
      if (!dryRun) await db.execute(`UPDATE ${table} SET is_active = 0 WHERE id = ?`, [m.new_id]);
    }
  };


  // ── Pictures ──────────────────────────────────────────────────────────────
  // The old system stores only a path relative to its program folder (e.g. \images\items\pizza.jpg).
  // Copy that folder to the new server, point LEGACY_IMAGES_DIR at it, and the files are picked up here.
  const imagesDir = opts.imagesDir && fs.existsSync(opts.imagesDir) ? opts.imagesDir : null;
  let byBase: Map<string, string> | null = null;
  const indexImages = () => {
    byBase = new Map();
    const walk = (d: string, depth: number) => {
      if (depth > 6) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full, depth + 1);
        else if (/\.(jpe?g|png|gif|webp|bmp)$/i.test(e.name)) byBase!.set(e.name.toLowerCase(), full);
      }
    };
    if (imagesDir) walk(imagesDir, 0);
  };
  const imgStats = { found: 0, missing: 0, none: 0 };
  /** Returns the web path (/uploads/menu/...) for a legacy picture path, or null. */
  const takeImage = (raw: any, kind: string, legacyId: string): string | null => {
    const rel = str(raw, 255).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) { imgStats.none++; return null; }
    if (!imagesDir) { imgStats.missing++; return null; }
    if (!byBase) indexImages();
    const direct = path.join(imagesDir, rel);
    const src = (fs.existsSync(direct) && fs.statSync(direct).isFile() && direct) || byBase!.get(path.basename(rel).toLowerCase());
    if (!src) { imgStats.missing++; return null; }
    imgStats.found++;
    const name = `legacy-${kind}-${legacyId}${path.extname(src).toLowerCase()}`;
    if (!dryRun) fs.copyFileSync(src, path.join(MENU_IMG_DIR, name));
    return `/uploads/menu/${name}`;
  };
  const imageNote = (r: EntityReport) => {
    if (imgStats.found + imgStats.missing === 0) return;
    r.notes.push(`Pictures: ${imgStats.found} copied` + (imgStats.missing ? `, ${imgStats.missing} referenced but not found` : '') +
      (imagesDir ? '' : ' — set LEGACY_IMAGES_DIR to the copied picture folder to import them'));
    imgStats.found = imgStats.missing = imgStats.none = 0;
  };
  const SCRIPT = (t: string) => /[\u0600-\u06FF]/.test(t) ? 'ar' : /[\u0400-\u04FF]/.test(t) ? 'ru' : /[\u0590-\u05FF]/.test(t) ? 'he' : 'en';

  // ── Floor plans + tables ──────────────────────────────────────────────────
  const zones = await read('zones', 'zones → floor plans');
  const planIds = new Map<string, number>();
  if (zones) {
    const { r, cols, rows } = zones; const seen = new Set<string>();
    for (const row of rows) {
      const id = str(row[cols.id]), name = str(row[cols.name], 100) || `Zone ${id}`;
      seen.add(id);
      let nid = await map.get('zone', id);
      if (nid) { r.updated++; if (!dryRun) await db.execute('UPDATE floor_plans SET name=? WHERE id=?', [name, nid]); }
      else { r.created++; if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO floor_plans (branch_id, name) VALUES (?,?)', [branchId, name]); nid = ins.insertId; } }
      if (nid) { planIds.set(id, nid); await map.set('zone', id, nid); }
      sample(r, { zone: id, name });
    }
    await deactivateMissing(r, 'zone', seen, 'floor_plans');
  }
  const tabs = await read('tables', 'tables');
  if (tabs) {
    const { r, cols, rows } = tabs; const seen = new Set<string>();
    let fallbackPlan: number | null = null;
    const ensureFallback = async () => {
      if (fallbackPlan || dryRun) return fallbackPlan;
      const [ex]: any = await db.execute("SELECT id FROM floor_plans WHERE branch_id=? AND name='Imported' LIMIT 1", [branchId]);
      if (ex.length) return (fallbackPlan = ex[0].id);
      const [ins]: any = await db.execute("INSERT INTO floor_plans (branch_id, name) VALUES (?, 'Imported')", [branchId]);
      return (fallbackPlan = ins.insertId);
    };
    const hasPos = !!(cols.x && cols.y);
    if (!hasPos) r.notes.push('No position columns found: tables are laid out in a grid, adjust them later.');
    let i = 0;
    for (const row of rows) {
      if (cols.objType && Number(row[cols.objType]) > 0) { r.skipped++; continue; }   // walls / decoration, not tables
      const id = str(row[cols.id]); const label = str(row[cols.label], 50) || id;
      seen.add(id);
      const plan = cols.zone && planIds.has(str(row[cols.zone])) ? planIds.get(str(row[cols.zone]))! : (zones && cols.zone ? null : await ensureFallback());
      if (!plan && !dryRun) { r.skipped++; r.notes.push(`Table ${label}: its zone was not imported`); continue; }
      const x = hasPos ? Math.round(num(row[cols.x])) || 0 : 50 + (i % 6) * 130;
      const y = hasPos ? Math.round(num(row[cols.y])) || 0 : 50 + Math.floor(i / 6) * 130;
      const w = cols.w ? Math.round(num(row[cols.w])) || 80 : 80, h = cols.h ? Math.round(num(row[cols.h])) || 80 : 80;
      const seats = cols.seats ? Math.round(num(row[cols.seats])) || 4 : 4;
      const active = cols.active ? truthy(row[cols.active]) : true;
      i++;
      let nid = await map.get('table', id);
      if (nid) { r.updated++; if (!dryRun) await db.execute('UPDATE tables SET label=?, pos_x=?, pos_y=?, width=?, height=?, capacity=?, is_active=? WHERE id=?', [label, x, y, w, h, seats, active ? 1 : 0, nid]); }
      else { r.created++; if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO tables (floor_plan_id, label, pos_x, pos_y, width, height, capacity, is_active) VALUES (?,?,?,?,?,?,?,?)', [plan, label, x, y, w, h, seats, active ? 1 : 0]); nid = ins.insertId; } }
      if (nid) await map.set('table', id, nid);
      sample(r, { table: label, x, y });
    }
    if (r.skipped) r.notes.push(`${r.skipped} non-table objects (walls/decoration) were not imported`);
    await deactivateMissing(r, 'table', seen, 'tables');
  }

  // ── VAT rate history (legacy table: a date and a percent) ──
  {
    const r = blank('vatrates'); report.entities.push(r);
    const t = findTable(profile, ['stock_vat', 'stockvat', 'vat', 'vats', 'vat_rates', 'vatrates', 'vat_history', 'vathistory', 'tva', 'maam', 'taxes', 'taxrates', 'vat_table']) ?? profile.tables.find((x) => /vat|tva|maam|tax/i.test(x.name) && x.columns.some((c) => /date|time|from/i.test(c.name)) && x.columns.some((c) => /^(?!.*(date|time|id)).*/i.test(c.name) && /int|decimal|numeric|float|double/i.test(c.type)));
    if (!t) r.notes.push('No legacy VAT-history table found (a table with a date and a percent). The built-in history is used: 17% before 1.1.2025, 18% from 1.1.2025. Edit it in Back Office → Settings → VAT.');
    else {
      r.source = t.name;
      const dateCol = t.columns.find((c) => /date|time|from|start/i.test(c.name) && !/id$/i.test(c.name))?.name;
      const pctCol = t.columns.find((c) => c.name !== dateCol && /int|decimal|numeric|float|double/i.test(c.type) && c.key !== 'PRI' && !/id$/i.test(c.name))?.name;
      r.columns = { ...(dateCol ? { date: dateCol } : {}), ...(pctCol ? { percent: pctCol } : {}) };
      if (!dateCol || !pctCol) r.notes.push(`Skipped: need a date and a percent column. Columns present: ${t.columns.map((c) => c.name).join(', ')}`);
      else {
        const rows = await q(`SELECT * FROM \`${t.name}\``); r.found = rows.length;
        const days = new Map<string, number>();
        for (const x of rows) {
          const v = num(x[pctCol]); const d = x[dateCol] instanceof Date ? x[dateCol] : new Date(String(x[dateCol]));
          if (!(v >= 0 && v <= 100) || Number.isNaN(d.getTime())) { r.skipped++; continue; }
          days.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, v);
        }
        for (const [day, v] of days) {
          if (!dryRun) await db.execute('INSERT INTO vat_rates (branch_id, effective_from, percent) VALUES (?,?,?) ON DUPLICATE KEY UPDATE percent = VALUES(percent)', [branchId, day, v]);
          r.created++; sample(r, { from: day, percent: v });
        }
        if (days.size) r.notes.push('The VAT history is replaced by the legacy dates. Check it in Back Office → Settings → VAT.');
      }
    }
  }
  const vatNow = await vatRateAt(branchId, new Date(), db as any);

  // ── Menu groups + items ───────────────────────────────────────────────────
  const groups = await read('groups', 'menu groups');
  const groupIds = new Map<string, number>();
  if (groups) {
    const { r, cols, rows } = groups; const seen = new Set<string>(); let nested = 0;
    for (const row of rows) {
      const id = str(row[cols.id]); const name = str(row[cols.name]) || `Group ${id}`;
      const name2 = cols.name2 ? str(row[cols.name2]) || null : null;
      const sort = cols.sort ? Math.round(num(row[cols.sort])) || 0 : 0;
      const color = cols.color && /^#[0-9a-f]{6}$/i.test(str(row[cols.color])) ? str(row[cols.color]) : null;
      const active = cols.active ? truthy(row[cols.active]) : true;
      const image = cols.image ? takeImage(row[cols.image], 'g', id) : null;
      if (cols.parent && Number(row[cols.parent]) > 0) nested++;
      seen.add(id);
      let nid = await map.get('group', id);
      if (nid) { r.updated++; if (!dryRun) await db.execute('UPDATE menu_groups SET name_primary=?, name_secondary=?, sort_order=?, color=COALESCE(?, color), image_url=COALESCE(?, image_url), is_active=? WHERE id=?', [name, name2, sort, color, image, active ? 1 : 0, nid]); }
      else { r.created++; if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO menu_groups (branch_id, name_primary, name_secondary, sort_order, color, image_url, is_active) VALUES (?,?,?,?,?,?,?)', [branchId, name, name2, sort, color, image, active ? 1 : 0]); nid = ins.insertId; } }
      if (nid) { groupIds.set(id, nid); await map.set('group', id, nid); }
      sample(r, { group: name, secondary: name2 });
    }
    if (cols.parent) for (const row of rows) {
      const pid = Number(row[cols.parent]) > 0 ? str(row[cols.parent]) : '';
      const me = groupIds.get(str(row[cols.id])), par = pid ? groupIds.get(pid) : undefined;
      if (!dryRun && me) await db.execute('UPDATE menu_groups SET parent_id = ? WHERE id = ?', [par && par !== me ? par : null, me]);
    }
    if (nested) r.notes.push(`${nested} groups are sub-groups of another group; they keep their parent (Back Office → Menu → Groups)`);
    imageNote(r);
    await deactivateMissing(r, 'group', seen, 'menu_groups');
  }
  const items = await read('items', 'menu items');
  // Old items that are only used as add-ons (options) keep their price in `choicePrice`, `price` is 0: it is the price used as a menu item, and as the add-on price
  const addOnPrice = new Map<string, number>();
  if (items) {
    const { r, cols, rows } = items; const seen = new Set<string>();
    let addOnPriced = 0, keptEdited = 0;
    let fallbackGroup: number | null = null;
    const ensureFallback = async () => {
      if (fallbackGroup || dryRun) return fallbackGroup;
      const [ex]: any = await db.execute("SELECT id FROM menu_groups WHERE branch_id=? AND name_primary='Imported' LIMIT 1", [branchId]);
      if (ex.length) return (fallbackGroup = ex[0].id);
      const [ins]: any = await db.execute("INSERT INTO menu_groups (branch_id, name_primary) VALUES (?, 'Imported')", [branchId]);
      return (fallbackGroup = ins.insertId);
    };
    if (!cols.group || !groups) r.notes.push('Groups could not be linked: all items go to a group called "Imported".');
    for (const row of rows) {
      const id = str(row[cols.id]); const name = str(row[cols.name]);
      let price = num(row[cols.price]);
      if (!name) { r.skipped++; continue; }
      const cPrice = num(row.choicePrice);
      if (Number.isFinite(cPrice) && cPrice > 0) { addOnPrice.set(id, cPrice); if (price === 0 && truthy(cols.active ? row[cols.active] : 1)) { price = cPrice; addOnPriced++; } }
      if (!Number.isFinite(price) || price < 0) { r.skipped++; r.notes.push(`Item ${id} "${name}": unreadable price "${row[cols.price]}"`); continue; }
      const gid = cols.group && groupIds.has(str(row[cols.group])) ? groupIds.get(str(row[cols.group]))! : await ensureFallback();
      if (!gid && !dryRun) { r.skipped++; continue; }
      const takeaway = cols.takeaway && Number.isFinite(num(row[cols.takeaway])) ? num(row[cols.takeaway]) : null;
      // the legacy item column is a SHARE of the VAT rate: 100 = full, 50 = half, 0 = exempt
      const share = cols.vat && Number.isFinite(num(row[cols.vat])) ? Math.max(0, Math.min(100, num(row[cols.vat]))) : 100;
      const vat = Math.round(vatNow * share) / 100;
      const name2 = cols.name2 ? str(row[cols.name2]) || null : null;
      const barcode = cols.barcode ? str(row[cols.barcode], 100) || null : null;
      const sort = cols.sort ? Math.round(num(row[cols.sort])) || 0 : 0;
      const active = cols.active ? truthy(row[cols.active]) : true;
      const image = cols.image ? takeImage(row[cols.image], 'i', id) : null;
      seen.add(id);
      let nid = await map.get('item', id);
      if (nid) {
        const [[lk]]: any = await db.execute('SELECT legacy_locked AS l FROM menu_items WHERE id = ?', [nid]);
        if (lk?.l) { keptEdited++; seen.add(id); sample(r, { item: name, kept: 'edited in the new system' }); continue; }       // saved in the new Back Office: not overwritten
      }
      if (nid) { r.updated++; if (!dryRun) await db.execute('UPDATE menu_items SET group_id=?, name_primary=?, name_secondary=?, price=?, price_takeaway=?, vat_share=?, vat_rate=?, barcode=?, sort_order=?, image_url=COALESCE(?, image_url), is_active=? WHERE id=?', [gid, name, name2, price, takeaway, share, vat, barcode, sort, image, active ? 1 : 0, nid]); }
      else { r.created++; if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO menu_items (group_id, code, name_primary, name_secondary, price, price_takeaway, vat_share, vat_rate, barcode, sort_order, image_url, is_active) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [gid, `L${id}`, name, name2, price, takeaway, share, vat, barcode, sort, image, active ? 1 : 0]); nid = ins.insertId; } }
      if (nid) await map.set('item', id, nid);
      sample(r, { item: name, price });
    }
    if (keptEdited) r.notes.push(`${keptEdited} items were edited in the new system (Back Office) and are not overwritten by the old database.`);
    if (addOnPriced) r.notes.push(`${addOnPriced} active items have price 0 in the old system and a price only as an add-on ("choicePrice"): that price is used for them.`);
    imageNote(r);
    // Names in other languages (Arabic / Russian): items_unicode holds one row per item and language
    const uni = profile.tables.find((t) => t.name.toLowerCase() === 'items_unicode');
    if (uni && uni.columns.some((c) => c.name === 'iu_itemID') && uni.columns.some((c) => c.name === 'iu_name')) {
      let ar = 0, ru = 0;
      for (const u of await q('SELECT iu_itemID, iu_name FROM `' + uni.name + '`')) {
        const nid = await map.get('item', str(u.iu_itemID)); const nm = str(u.iu_name, 200);
        if (!nid || !nm) continue;
        const lang = SCRIPT(nm);
        if (lang !== 'ar' && lang !== 'ru') continue;
        lang === 'ar' ? ar++ : ru++;
        if (!dryRun) await db.execute(`UPDATE menu_items SET name_${lang} = ? WHERE id = ?`, [nm, nid]);
      }
      r.notes.push(`Translations: ${ar} Arabic and ${ru} Russian item names imported from items_unicode`);
    } else r.notes.push('No items_unicode table: Arabic/Russian item names were not imported');
    await deactivateMissing(r, 'item', seen, 'menu_items');
  }

  // ── Employee groups ───────────────────────────────────────────────────────
  // The old "employeesgroups" become employee groups (name, default role, default hourly rate). The role is only a first guess from the name.
  const roleOf = (n: string): 'manager' | 'cashier' | 'waiter' | 'kitchen' => {
    const x = n.toLowerCase();
    if (/מנהל|manager|admin|בעלים|owner|אחמ/.test(x)) return 'manager';
    if (/קופא|cashier/.test(x)) return 'cashier';
    if (/מטבח|kitchen|chef|טבח/.test(x)) return 'kitchen';
    return 'waiter';
  };
  const groupNew = new Map<string, { id: number; active: boolean }>();       // legacy group id -> new group
  const tEg = findTable(profile, ['employeesgroups']);
  if (tEg) {
    const r = blank('employeesgroups → employee groups'); report.entities.push(r); r.source = tEg.name;
    const rows = await q('SELECT employeesGroupID AS id, empGrpPrimeLang AS a, empGrpSecLang AS b, empGrpHourCost AS cost FROM `' + tEg.name + '`'); r.found = rows.length;
    for (const g of rows) {
      const lid = str(g.id); const name = (str(g.a, 80) || str(g.b, 80) || `Group ${lid}`);
      const active = !/לא פעיל|inactive/i.test(name); const rate = num(g.cost) > 0 ? num(g.cost) : null;
      let nid = await map.get('empgroup', lid);
      if (!nid && !dryRun) { const [ex]: any = await db.execute('SELECT id FROM employee_groups WHERE branch_id = ? AND name = ?', [branchId, name]); if (ex.length) nid = ex[0].id; }
      if (nid) { r.updated++; if (!dryRun) await db.execute('UPDATE employee_groups SET name = ?, is_active = ? WHERE id = ?', [name, active ? 1 : 0, nid]); }   // role / rate: the manager may have changed them
      else { r.created++; if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO employee_groups (branch_id, name, role, hourly_rate, is_active, sort_order) VALUES (?,?,?,?,?,?)', [branchId, name, roleOf(name), rate, active ? 1 : 0, Number(lid) || 0]); nid = ins.insertId; } }
      if (nid) { await map.set('empgroup', lid, nid); groupNew.set(lid, { id: nid, active }); } else groupNew.set(lid, { id: 0, active });
      sample(r, { group: name, role: roleOf(name), hourlyRate: rate, active });
    }
    r.notes.push('Roles are guessed from the group names (manager / cashier / kitchen, otherwise waiter): check them in Back Office → Employees → Groups.');
  } else {
    const r = blank('employeesgroups → employee groups'); report.entities.push(r);
    r.notes.push('No legacy table named employeesgroups was found in the connection profile (tables seen: ' + profile.tables.map((x) => x.name).filter((n) => /emp|group/i.test(n)).join(', ') + '). Use "Test connection" again to refresh the profile.');
  }

  // ── Employees ─────────────────────────────────────────────────────────────
  const emps = await read('employees', 'employees → employees');
  if (emps) {
    const { r, rows } = emps; const seen = new Set<string>();
    r.notes.push('The old system has no PIN for employees: every imported employee needs a PIN (Back Office → Employees) before he can sign in or punch. Nobody is made administrator.');
    // last shift per employee: somebody who has not worked for 180 days is imported as inactive
    const tWhE = findTable(profile, ['work_hours']);
    const lastShift = new Map<string, string>();
    if (tWhE) for (const x of await q(`SELECT whEmpID AS id, DATE_FORMAT(MAX(startDateTime), '%Y-%m-%d') AS d FROM \`${tWhE.name}\` GROUP BY whEmpID`)) lastShift.set(str(x.id), str(x.d));
    const cutoff = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10), today = new Date().toISOString().slice(0, 10);
    const realDate = (v: any) => { const d = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) && d > '2001-01-02' ? d : null; };     // the old program stores "no date" as 2001-01-01
    const heb = /[\u0590-\u05FF]/;
    let inactive = 0, noHistory = 0, pinsSet = 0; const usedPins = new Set<string>();
    for (const row of rows) {
      const id = str(row.employeeID ?? row.EmployeeID ?? row.id);
      const a = str(row.empPrimeLang, 100), b = str(row.empSecLang, 100);
      // the second name is a surname, unless it is only the Latin spelling of a Hebrew first name
      const useB = !!b && !(heb.test(a) && !heb.test(b) && /^[\x00-\x7F\s.'-]+$/.test(b));
      const full = `${a} ${useB ? b : ''}`.trim() || `Employee ${id}`;
      const [first, ...rest] = full.split(/\s+/); const last = rest.join(' ');
      const g = groupNew.get(str(row.empGroupID));
      const hire = realDate(row.startDate), end = realDate(row.endDate), last180 = lastShift.get(id) || '';
      let active = truthy(row.EmployeeActive) && (g ? g.active : true) && (!end || end >= today) && last180 >= cutoff;
      if (!last180) noHistory++;
      if (!active) inactive++;
      const rawIdent = str(row.employeeIdent, 15), idn = rawIdent || null;
      let initPin = ''; if (active) { const idPin = id.replace(/\D/g, '').padStart(4, '0').slice(0, 6); initPin = /^\d{4,6}$/.test(rawIdent) && !usedPins.has(rawIdent) ? rawIdent : (!usedPins.has(idPin) ? idPin : ''); }
      const pinOk = !!initPin; if (pinOk) usedPins.add(initPin);
      const ownRate = num(row.empHourCost) > 0 ? num(row.empHourCost) : null;
      seen.add(id);
      let nid = await map.get('employee', id);
      if (nid) {
        r.updated++;
        // never overwrite PIN / role / active / rate here: they may have been changed in the new system
        if (!dryRun) await db.execute('UPDATE employees SET first_name=?, last_name=?, id_number=COALESCE(id_number, ?), hire_date=COALESCE(hire_date, ?), group_id=COALESCE(group_id, ?) WHERE id=?', [first, last, idn, hire, g?.id || null, nid]);
      } else {
        r.created++;
        if (!dryRun) {
          const role = g ? (((await db.execute('SELECT role FROM employee_groups WHERE id = ?', [g.id]))[0][0] || {}).role || 'waiter') : 'waiter';
          const [ins]: any = await db.execute('INSERT INTO employees (branch_id, code, first_name, last_name, role, pin, is_active, id_number, hire_date, group_id, hourly_rate) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [branchId, `L${id}`, first, last, role, pinOk ? await bcrypt.hash(initPin, 10) : '!', active ? 1 : 0, idn, hire, g?.id || null, ownRate]);       // pin '!' = no PIN yet (never matches)
          nid = ins.insertId; if (pinOk) pinsSet++;
          if (ownRate) await db.execute('INSERT IGNORE INTO employee_rates (employee_id, effective_from, hourly_rate) VALUES (?,?,?)', [nid, hire || '2000-01-01', ownRate]);
        }
      }
      if (nid) await map.set('employee', id, nid);
      sample(r, { employee: full, group: g ? groupNew.get(str(row.empGroupID)) && str(row.empGroupID) : '', active, lastShift: last180 || '—' });
    }
    if (pinsSet || !dryRun) r.notes.push(`${pinsSet} active employees got an initial PIN: their old "ident" number when it is 4–6 digits, otherwise their old employee ID padded to 4 digits (ID 37 → 0037). It is easy to guess: ask them to change it. Inactive employees get no PIN.`);
    r.notes.push(`${inactive} of ${rows.length} employees are imported INACTIVE (left, in the "inactive" group, or no shift in the last 180 days; ${noHistory} never worked a shift). They stay available for the history: tick "Show inactive" to see them.`);
    await deactivateMissing(r, 'employee', seen, 'employees');
  }

  // ── Shifts (work_hours / work_hours_active) ───────────────────────────────
  // Already imported shifts are never touched (a manager may have corrected them): only newer legacy rows are added.
  const tWh = findTable(profile, ['work_hours']);
  if (tWh && emps) {
    const r = blank('work_hours → shifts'); report.entities.push(r); r.source = tWh.name;
    const empNew = new Map<string, number>(); for (const m of await map.allMapped('employee')) empNew.set(m.legacy_id, m.new_id);
    if (dryRun) for (const x of emps.rows) { const k = str(x.employeeID ?? x.EmployeeID ?? x.id); if (!empNew.has(k)) empNew.set(k, -1); }     // dry run: nothing is created yet, assume they will be
    const [[ps]]: any = await db.execute('SELECT max_shift_hours AS m FROM payroll_settings WHERE branch_id = ?', [branchId]).then((x: any) => (x[0].length ? x : [[{}]]));
    const cap = Number(ps?.m) > 0 ? Number(ps.m) : 14, SUSPECT = 18;       // longer than 18 hours: an exit nobody punched
    const [[mx]]: any = await db.execute('SELECT COALESCE(MAX(legacy_id), 0) AS m FROM shifts WHERE branch_id = ? AND legacy_id > 0', [branchId]);
    let last = Number(mx.m), zero = 0, neg = 0, unmapped = 0, capped = 0; const missingEmp = new Set<string>();
    const [[cnt]] = [await q(`SELECT COUNT(*) AS n FROM \`${tWh.name}\` WHERE whID > ?`, [last])];
    r.found = Number(cnt.n);
    const lw = (s: string): Date | null => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s); if (!m) return null; const d = localToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]); return new Date(d.getTime() + +m[6] * 1000); };
    for (;;) {
      const rows = await q(`SELECT whID AS id, whEmpID AS emp, DATE_FORMAT(startDateTime, '%Y-%m-%d %H:%i:%s') AS s, DATE_FORMAT(endDateTime, '%Y-%m-%d %H:%i:%s') AS e FROM \`${tWh.name}\` WHERE whID > ? ORDER BY whID LIMIT 4000`, [last]);
      if (!rows.length) break;
      const vals: any[] = []; let n = 0;
      for (const x of rows) {
        last = Number(x.id);
        const eid = empNew.get(str(x.emp)); if (!eid) { unmapped++; missingEmp.add(str(x.emp)); continue; }
        const s0 = lw(str(x.s)), e0 = lw(str(x.e));
        if (!s0 || !e0) { r.skipped++; continue; }
        if (e0 < s0) { neg++; continue; }
        if (e0.getTime() - s0.getTime() < 60000) { zero++; continue; }
        let out = e0, auto = 0, note: string | null = null;
        const hrs = (e0.getTime() - s0.getTime()) / 3600000;
        if (hrs > SUSPECT) { out = new Date(s0.getTime() + cap * 3600000); auto = 1; capped++; note = `legacy: exit recorded ${str(x.e)} (${hrs.toFixed(1)} h), please correct`; }
        vals.push(branchId, eid, s0, out, 'legacy', 'legacy', auto, note, Number(x.id)); n++;
      }
      r.created += n;
      if (!dryRun && n) await db.execute(`INSERT IGNORE INTO shifts (branch_id, employee_id, clock_in, clock_out, in_source, out_source, auto_closed, notes, legacy_id) VALUES ${Array(n).fill('(?,?,?,?,?,?,?,?,?)').join(',')}`, vals);
      if (r.samples.length < 3 && n) sample(r, { employeeLegacy: str(rows[0].emp), from: str(rows[0].s), to: str(rows[0].e) });
    }
    r.skipped += zero + neg + unmapped;
    if (zero) r.notes.push(`${zero} entries with the same start and end time (a double tap) were skipped.`);
    if (neg) r.notes.push(`${neg} entries whose exit is before the entry were skipped.`);
    if (unmapped) r.notes.push(`${unmapped} entries of employees that do not exist in the employees table were skipped (legacy ids: ${[...missingEmp].slice(0, 8).join(', ')}).`);
    if (capped) r.notes.push(`${capped} entries are longer than ${SUSPECT} hours (a forgotten exit): imported as ${cap}-hour shifts and flagged ⚠ with the original exit in the note, for a manager to correct. Everything else is imported as it was.`);
    // shifts still open in the old system: only a recent one is a real open shift
    const tAct = findTable(profile, ['work_hours_active']);
    if (tAct) {
      let open = 0, stale = 0;
      for (const x of await q(`SELECT empID AS emp, DATE_FORMAT(startDateTime, '%Y-%m-%d %H:%i:%s') AS s FROM \`${tAct.name}\``)) {
        const eid = empNew.get(str(x.emp)); const s0 = lw(str(x.s));
        if (!eid || !s0 || Date.now() - s0.getTime() > cap * 3600000 || s0.getTime() > Date.now() + 3600000) { stale++; continue; }
        open++;
        if (!dryRun) {
          const [o]: any = await db.execute('SELECT 1 FROM shifts WHERE employee_id = ? AND clock_out IS NULL', [eid]);
          if (!o.length) await db.execute("INSERT IGNORE INTO shifts (branch_id, employee_id, clock_in, in_source, legacy_id) VALUES (?,?,?,'legacy',?)", [branchId, eid, s0, -Number(x.emp)]);
        }
      }
      r.notes.push(`Open shifts of the old system: ${open} still running (imported open), ${stale} older ones ignored (nobody exited them).`);
    }
    if (r.found === 0 && last > 0) r.notes.push('No new entries since the last import.');
  }

  // ── Choices / add-ons ─────────────────────────────────────────────────────
  // Old model: `choice` rows are both groups and options. A row listed as choiceID1 in choice_details (or used as parentChoice)
  // is a GROUP, its choiceID2 rows are its OPTIONS. items_choice links an item to a group (or, if the row is a plain option,
  // directly to the item: those are collected into an "Extras" group).
  const tChoice = findTable(profile, ['choice']), tDet = findTable(profile, ['choice_details']), tIc = findTable(profile, ['items_choice']);
  if (tChoice && tIc) {
    const r = blank('choices → option groups'); report.entities.push(r); r.source = tChoice.name;
    const has = (c: string) => tChoice.columns.some((x) => x.name.toLowerCase() === c.toLowerCase());
    const rows = await q(`SELECT * FROM \`${tChoice.name}\``); r.found = rows.length;
    const byId = new Map<string, any>(rows.map((x: any) => [str(x.choiceID), x]));
    const details = tDet ? await q(`SELECT choiceID1, choiceID2 FROM \`${tDet.name}\``) : [];
    const links = await q(`SELECT itemID, choiceID FROM \`${tIc.name}\``);
    // subitems(choiceID, itemID): the MENU ITEMS offered inside a choice (e.g. choice "Drink add-on" → Cola, Sprite…)
    const tSub = findTable(profile, ['subitems']);
    const subKids = new Map<string, string[]>();
    if (tSub) for (const x of await q(`SELECT choiceID, itemID FROM \`${tSub.name}\``)) {
      const g = str(x.choiceID), it = str(x.itemID); if (!g || g === '0' || !it || !byId.has(g)) continue;
      const a = subKids.get(g) || []; if (!a.includes(it)) a.push(it); subKids.set(g, a);
    }
    const itemIds = new Map<string, number>(); for (const m of await map.allMapped('item')) itemIds.set(m.legacy_id, m.new_id);
    const kids = new Map<string, string[]>();
    const addKid = (g: string, o: string) => { if (g && g !== '0' && o && byId.has(o) && g !== o) { const a = kids.get(g) || []; if (!a.includes(o)) a.push(o); kids.set(g, a); } };
    for (const d of details) addKid(str(d.choiceID1), str(d.choiceID2));
    if (has('parentChoice')) for (const x of rows) addKid(str(x.parentChoice), str(x.choiceID));
    const isGroup = (id: string) => kids.has(id) || subKids.has(id);
    const picOf = (x: any, id: string) => (has('imageName') ? takeImage(x.imageName, 'c', id) : null);
    const nameOf = (x: any) => ({ a: str(x.primeLang, 100) || `Choice ${x.choiceID}`, b: str(x.secLang, 100) });
    const seen = new Set<string>(), seenOpt = new Set<string>();
    const groupNew = new Map<string, number>();
    const saveGroup = async (key: string, name: { a: string; b: string }, mandatory: boolean, max: number, active: boolean) => {
      seen.add(key);
      let nid = await map.get('choicegroup', key);
      if (nid) { r.updated++; if (!dryRun) await db.execute('UPDATE choice_groups SET name_primary=?, name_secondary=?, is_mandatory=?, max_allowed=?, is_active=? WHERE id=?', [name.a, name.b || null, mandatory ? 1 : 0, max, active ? 1 : 0, nid]); }
      else { r.created++; if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO choice_groups (branch_id, name_primary, name_secondary, is_mandatory, max_allowed, is_active) VALUES (?,?,?,?,?,?)', [branchId, name.a, name.b || null, mandatory ? 1 : 0, max, active ? 1 : 0]); nid = ins.insertId; } }
      if (nid) { groupNew.set(key, nid); await map.set('choicegroup', key, nid); }
      return nid;
    };
    const saveOption = async (gnid: number | null | undefined, key: string, x: any, order: number) => {
      seenOpt.add(key);
      const price = Number.isFinite(num(x.price)) ? num(x.price) : 0, nm = nameOf(x), act = truthy(x.choiceActive);
      const pic = picOf(x, str(x.choiceID));
      let nid = await map.get('choiceoption', key);
      if (nid) { if (!dryRun) await db.execute('UPDATE choice_options SET name_primary=?, name_secondary=?, extra_price=?, sort_order=?, is_active=?, image_url=COALESCE(?, image_url) WHERE id=?', [nm.a, nm.b || null, price, order, act ? 1 : 0, pic, nid]); }
      else if (!dryRun && gnid) { const [ins]: any = await db.execute('INSERT INTO choice_options (group_id, name_primary, name_secondary, extra_price, sort_order, is_active, image_url) VALUES (?,?,?,?,?,?,?)', [gnid, nm.a, nm.b || null, price, order, act ? 1 : 0, pic]); nid = ins.insertId; }
      if (nid) await map.set('choiceoption', key, nid);
    };
    for (const [gid, opts] of kids) {
      const g = byId.get(gid); if (!g) continue;
      const gn = await saveGroup(`g${gid}`, nameOf(g), Number(g.isMandatory) > 0, Math.max(0, Number(g.maxAllowed) || 0), truthy(g.choiceActive));
      let i = 0; for (const o of opts) await saveOption(gn, `o${gid}_${o}`, byId.get(o), i++);
      sample(r, { group: nameOf(g).a, options: opts.length });
    }
    // groups whose options are menu items (subitems): option name + price come from the item itself
    for (const [gid, its] of subKids) {
      const g = byId.get(gid); if (!g) continue;
      const gn = await saveGroup(`g${gid}`, nameOf(g), Number(g.isMandatory) > 0, Math.max(0, Number(g.maxAllowed) || 0), truthy(g.choiceActive));
      let i = 0, made = 0;
      for (const it of its) {
        const inew = itemIds.get(it); if (!inew) continue;
        const [[mi]]: any = await db.execute('SELECT name_primary, name_secondary, name_ar, name_ru, price, image_url, icon FROM menu_items WHERE id = ?', [inew]);
        if (!mi) continue;
        const key = `s${gid}_${it}`; seenOpt.add(key); made++;
        let nid = await map.get('choiceoption', key);
        // the add-on shows the same picture / icon as the menu item it stands for (its own copy of the file)
        let pic: string | null = null;
        if (mi.image_url && String(mi.image_url).startsWith('/uploads/menu/') && !dryRun) {
          const srcF = path.join(MENU_IMG_DIR, path.basename(mi.image_url)); const nm = `legacy-o-${gid}_${it}${path.extname(srcF).toLowerCase()}`;
          if (fs.existsSync(srcF)) { fs.copyFileSync(srcF, path.join(MENU_IMG_DIR, nm)); pic = `/uploads/menu/${nm}`; }
        }
        const vals = [mi.name_primary, mi.name_secondary, mi.name_ar, mi.name_ru, addOnPrice.get(it) ?? (Number(mi.price) || 0), i++, pic, mi.icon || null];
        if (nid) { if (!dryRun) await db.execute('UPDATE choice_options SET name_primary=?, name_secondary=?, name_ar=?, name_ru=?, extra_price=?, sort_order=?, image_url=COALESCE(?, image_url), icon=COALESCE(?, icon), is_active=1 WHERE id=?', [...vals, nid]); }
        else if (!dryRun && gn) { const [ins]: any = await db.execute('INSERT INTO choice_options (group_id, name_primary, name_secondary, name_ar, name_ru, extra_price, sort_order, image_url, icon) VALUES (?,?,?,?,?,?,?,?,?)', [gn, ...vals]); nid = ins.insertId; }
        if (nid) await map.set('choiceoption', key, nid);
      }
      sample(r, { group: nameOf(g).a, items: its.length, options: made });
    }
    // item links
    const extras = new Map<string, string[]>();      // item -> loose option ids
    let linked = 0, skippedLinks = 0;
    const wanted = new Map<number, number[]>();
    for (const l of links) {
      const it = str(l.itemID), ch = str(l.choiceID);
      if (!byId.has(ch)) { skippedLinks++; continue; }
      if (isGroup(ch)) { const nid = groupNew.get(`g${ch}`) ?? (await map.get('choicegroup', `g${ch}`)); const inew = itemIds.get(it); if (nid && inew) { (wanted.get(inew) || wanted.set(inew, []).get(inew)!).push(nid); linked++; } else if (!dryRun) skippedLinks++; }
      else (extras.get(it) || extras.set(it, []).get(it)!).push(ch);
    }
    // loose options: items sharing the same set of options share one "Extras" group
    const sets = new Map<string, string[]>();
    for (const [it, ch] of extras) { const k = [...new Set(ch)].sort().join(','); (sets.get(k) || sets.set(k, []).get(k)!).push(it); }
    let n = 0;
    for (const [k, its] of sets) {
      const members = k.split(',');
      const gn = await saveGroup(`x${k}`, { a: 'תוספות', b: 'Extras' }, false, 0, true); n++;
      let i = 0; for (const o of members) await saveOption(gn, `x${k}_${o}`, byId.get(o), i++);
      for (const it of its) { const inew = itemIds.get(it); if (gn && inew) { (wanted.get(inew) || wanted.set(inew, []).get(inew)!).push(gn); linked++; } }
    }
    if (!dryRun) for (const [inew, gl] of wanted) {
      // only imported links are replaced; groups attached by hand in the new system stay
      const imported = new Set<number>((await map.allMapped('choicegroup')).map((m) => m.new_id));
      const [cur]: any = await db.execute('SELECT group_id FROM item_choice_groups WHERE item_id = ?', [inew]);
      for (const c of cur) if (imported.has(c.group_id) && !gl.includes(c.group_id)) await db.execute('DELETE FROM item_choice_groups WHERE item_id=? AND group_id=?', [inew, c.group_id]);
      let o = 0; for (const gid of new Set(gl)) await db.execute('INSERT INTO item_choice_groups (item_id, group_id, sort_order) VALUES (?,?,?) ON DUPLICATE KEY UPDATE sort_order=VALUES(sort_order)', [inew, gid, o++]);
    }
    await deactivateMissing(r, 'choicegroup', seen, 'choice_groups');
    imageNote(r);
    r.notes.push(`${kids.size} option groups + ${n} "Extras" groups built; ${linked} item↔group links${skippedLinks ? `, ${skippedLinks} links skipped (unknown choice or item)` : ''}.`);
    r.notes.push(`${subKids.size} groups take their options from menu items (subitems); the option price is the item price — change it on Back Office → Options if the old system charged differently.`);
    r.notes.push('Group = a choice used in choice_details / as parentChoice. Check mandatory + max-allowed on the Back Office → Options screen. Translations (Arabic/Russian) are added there.');
  }

  // ── Print functions, printers and terminals ──────────────────────────────────────
  // printfunctions        document types: billType 1 = order bons (Kitchen, Bar…) → print functions; the others (bills, reports, labels…) are not bons
  // items_printfunctions  item / group → function (add-ons made from items copy their item's functions)
  // printterminals        the physical printers → printers (= KDS tabs); only the ones that order bons are mapped to
  // terminals             the tills (name + IP only: licences, passwords and payment settings are NOT copied)
  // terminalsprinters     (terminal, function) → printers in order (tpOrder)
  {
    const tbl = (...names: string[]) => profile.tables.find((x) => names.includes(x.name.toLowerCase()));
    const col = (t: { columns: { name: string }[] }, ...names: string[]) => { for (const n of names) { const c = t.columns.find((x) => x.name.toLowerCase() === n.toLowerCase()); if (c) return c.name; } return undefined; };
    const fnT = tbl('printfunctions'), ipT = tbl('items_printfunctions'), ptT = tbl('printterminals'), teT = tbl('terminals'), tpT = tbl('terminalsprinters');
    const rF = blank('printfunctions'), rP = blank('printterminals'), rT = blank('terminals'), rM = blank('terminalsprinters'), rI = blank('items_printfunctions');
    report.entities.push(rF, rP, rT, rM, rI);
    const missing = (r: EntityReport, t: any, name: string) => { if (!t) { r.notes.push(`No legacy table found (${name})`); return true; } r.source = t.name; return false; };

    // 1) print functions (order bons only)
    const fnNew = new Map<string, number>();       // legacy pfID -> new function id
    const orderFn = new Set<string>();             // legacy pfID of the order bons (billType 1)
    if (!missing(rF, fnT, 'printfunctions')) {
      const idc = col(fnT!, 'pfID', 'printFunctionID', 'id'), bt = col(fnT!, 'billType'), nc = col(fnT!, 'primelang', 'name'), n2 = col(fnT!, 'seclang'), ac = col(fnT!, 'pfActive', 'active');
      rF.columns = Object.fromEntries(Object.entries({ id: idc, billType: bt, name: nc, name2: n2, active: ac }).filter(([, v]) => v) as [string, string][]);
      if (!idc) rF.notes.push(`Skipped: no id column. Columns present: ${fnT!.columns.map((c) => c.name).join(', ')}`);
      else {
        const rows = await q(`SELECT * FROM \`${fnT!.name}\``); rF.found = rows.length;
        const seen = new Set<string>(); const other: string[] = []; let order = 1;
        for (const x of rows) {
          const lid = str(x[idc]);
          if (bt && Number(x[bt]) !== 1) { rF.skipped++; other.push(str(nc ? x[nc] : lid, 30)); continue; }   // not an order bon
          seen.add(lid); orderFn.add(lid);
          const name = (nc && str(x[nc], 100)) || `Function ${lid}`, name2 = n2 ? str(x[n2], 100) || null : null, act = ac ? truthy(x[ac]) : true;
          let nid = await map.get('printfunction', lid);
          if (nid) { if (!dryRun) await db.execute('UPDATE print_functions SET name=?, name_secondary=?, is_active=?, sort_order=? WHERE id=?', [name, name2, act ? 1 : 0, order, nid]); rF.updated++; }
          else { if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO print_functions (branch_id, name, name_secondary, is_active, sort_order) VALUES (?,?,?,?,?)', [branchId, name, name2, act ? 1 : 0, order]); nid = ins.insertId; } rF.created++; }
          order++; if (nid) { fnNew.set(lid, nid); await map.set('printfunction', lid, nid); }
          sample(rF, { function: name });
        }
        await deactivateMissing(rF, 'printfunction', seen, 'print_functions');
        if (other.length) rF.notes.push(`Not order bons, not imported: ${other.join(', ')}.`);
        rF.notes.push('Mark the function that should get dishes with no function as "Default" (Back Office → Printers).');
      }
    }

    // 2) terminals
    const termNew = new Map<string, number>();
    if (!missing(rT, teT, 'terminals')) {
      const idc = col(teT!, 'terminalID', 'id'), nc = col(teT!, 'termPrimeLang', 'ComputerName', 'name'), ipc = col(teT!, 'IP'), ac = col(teT!, 'isActive');
      rT.columns = Object.fromEntries(Object.entries({ id: idc, name: nc, ip: ipc, active: ac }).filter(([, v]) => v) as [string, string][]);
      if (!idc) rT.notes.push('Skipped: no id column');
      else {
        const rows = await q(`SELECT * FROM \`${teT!.name}\``); rT.found = rows.length; const seen = new Set<string>();
        for (const x of rows) {
          const lid = str(x[idc]); if (ac && !truthy(x[ac])) { rT.skipped++; continue; } seen.add(lid);
          const name = (nc && str(x[nc], 100)) || `Terminal ${lid}`, ip = ipc ? str(x[ipc], 45) || null : null;
          let nid = await map.get('terminal', lid);
          if (nid) { if (!dryRun) await db.execute('UPDATE terminals SET name=?, ip_address=?, is_active=1 WHERE id=?', [name, ip, nid]); rT.updated++; }
          else { if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO terminals (branch_id, name, ip_address) VALUES (?,?,?)', [branchId, name, ip]); nid = ins.insertId; } rT.created++; }
          if (nid) { termNew.set(lid, nid); await map.set('terminal', lid, nid); }
          sample(rT, { terminal: name, ip });
        }
        await deactivateMissing(rT, 'terminal', seen, 'terminals');
        rT.notes.push('Only the name and IP are copied. Licences, passwords and card-terminal settings stay in the old system.');
      }
    }

    // 3) printers: only those that an order function prints on
    const prNew = new Map<string, number>();
    const mapRows: any[] = []; let usedPrinters = new Set<string>();
    if (!missing(rM, tpT, 'terminalsprinters')) {
      const tc = col(tpT!, 'tpTerminalID', 'terminalID'), fc = col(tpT!, 'pfID'), oc = col(tpT!, 'tpOrder'), pc = col(tpT!, 'ptID'), ac = col(tpT!, 'tpActive');
      rM.columns = Object.fromEntries(Object.entries({ terminal: tc, function: fc, order: oc, printer: pc, active: ac }).filter(([, v]) => v) as [string, string][]);
      if (!tc || !fc || !pc) rM.notes.push(`Skipped: could not find the terminal / function / printer columns. Columns present: ${tpT!.columns.map((c) => c.name).join(', ')}`);
      else {
        const rows = await q(`SELECT * FROM \`${tpT!.name}\``); rM.found = rows.length;
        for (const x of rows) {
          if (ac && !truthy(x[ac])) { rM.skipped++; continue; }
          if (!orderFn.has(str(x[fc]))) { rM.skipped++; continue; }      // a bill / report function: not an order bon
          mapRows.push({ t: str(x[tc]), f: str(x[fc]), o: oc ? Number(x[oc]) || 0 : 0, p: str(x[pc]) }); usedPrinters.add(str(x[pc]));
        }
      }
    }
    if (!missing(rP, ptT, 'printterminals')) {
      const idc = col(ptT!, 'ptID', 'id'), nc = col(ptT!, 'ptPrinterPath', 'name'), ac = col(ptT!, 'ptActive');
      rP.columns = Object.fromEntries(Object.entries({ id: idc, name: nc, active: ac }).filter(([, v]) => v) as [string, string][]);
      if (!idc) rP.notes.push('Skipped: no id column');
      else {
        const rows = await q(`SELECT * FROM \`${ptT!.name}\``); rP.found = rows.length; const seen = new Set<string>(); const unused: string[] = []; let order = 1;
        for (const x of rows) {
          const lid = str(x[idc]);
          if (!usedPrinters.has(lid) || (ac && !truthy(x[ac]))) { rP.skipped++; unused.push(str(nc ? x[nc] : lid, 30) || lid); continue; }
          seen.add(lid);
          const name = (nc && str(x[nc], 100)) || `Printer ${lid}`;
          let nid = await map.get('printer', lid);
          if (nid) { if (!dryRun) await db.execute('UPDATE printers SET name=?, is_active=1, sort_order=? WHERE id=?', [name, order, nid]); rP.updated++; }
          else { if (!dryRun) { const [ins]: any = await db.execute("INSERT INTO printers (branch_id, name, kind, sort_order) VALUES (?,?,'kds',?)", [branchId, name, order]); nid = ins.insertId; } rP.created++; }
          order++; if (nid) { prNew.set(lid, nid); await map.set('printer', lid, nid); }
          sample(rP, { printer: name });
        }
        await deactivateMissing(rP, 'printer', seen, 'printers');
        if (unused.length) rP.notes.push(`Not used by any order bon, not imported (receipt / report printers): ${unused.join(', ')}.`);
        rP.notes.push('Each imported printer is a tab on the KDS screen. Paper printing is not switched on yet.');
      }
    }
    if (mapRows.length) {
      if (!dryRun) {
        // replace the settings of the imported functions only
        for (const fid of new Set(fnNew.values())) await db.execute('DELETE FROM function_printers WHERE function_id = ?', [fid]);
        let n = 0;
        for (const m of mapRows) {
          const fid = fnNew.get(m.f), pid = prNew.get(m.p), tid = termNew.get(m.t);
          if (!fid || !pid || !tid) continue;
          await db.execute('INSERT INTO function_printers (function_id, terminal_id, printer_id, sort_order) VALUES (?,?,?,?)', [fid, tid, pid, m.o]); n++;
        }
        rM.created = n;
      } else rM.created = mapRows.length;
      rM.notes.push('(terminal, function) → printers in the old order. A terminal with no setting for a function uses the setting for "all terminals" (Back Office → Printers).');
      sample(rM, { settings: mapRows.length });
    }

    // 4) which items / groups print on which function
    if (!missing(rI, ipT, 'items_printfunctions')) {
      const ic = col(ipT!, 'itemID'), fc = col(ipT!, 'pfID'), gc = col(ipT!, 'GroupID');
      rI.columns = Object.fromEntries(Object.entries({ item: ic, function: fc, group: gc }).filter(([, v]) => v) as [string, string][]);
      if (!ic || !fc) rI.notes.push(`Skipped: could not find the item / function columns. Columns present: ${ipT!.columns.map((c) => c.name).join(', ')}`);
      else {
        const rows = await q(`SELECT * FROM \`${ipT!.name}\``); rI.found = rows.length;
        const items = new Map<string, number>(); for (const m of await map.allMapped('item')) items.set(m.legacy_id, m.new_id);
        const groups = new Map<string, number>(); for (const m of await map.allMapped('group')) groups.set(m.legacy_id, m.new_id);
        const wantI = new Map<number, Set<number>>(), wantG = new Map<number, Set<number>>(); let skipped = 0;
        for (const x of rows) {
          const fid = fnNew.get(str(x[fc])); if (!fid) { skipped++; continue; }
          const iid = x[ic] != null && x[ic] !== '' ? items.get(str(x[ic])) : undefined, gid = gc && x[gc] != null && x[gc] !== '' ? groups.get(str(x[gc])) : undefined;
          if (iid) { (wantI.get(iid) || wantI.set(iid, new Set()).get(iid)!).add(fid); rI.created++; }
          else if (gid && (x[ic] == null || x[ic] === '' || Number(x[ic]) === 0)) { (wantG.get(gid) || wantG.set(gid, new Set()).get(gid)!).add(fid); rI.created++; }
          else skipped++;
        }
        if (!dryRun) {
          for (const [gid, fs] of wantG) {
            await db.execute('DELETE FROM group_print_functions WHERE group_id = ?', [gid]);
            for (const f of fs) await db.execute('INSERT INTO group_print_functions (group_id, function_id) VALUES (?,?)', [gid, f]);
            const [its]: any = await db.execute('SELECT id FROM menu_items WHERE group_id = ?', [gid]);       // dishes without a setting of their own follow their group
            for (const it of its) if (!wantI.has(it.id)) for (const f of fs) await db.execute('INSERT IGNORE INTO item_print_functions (item_id, function_id) VALUES (?,?)', [it.id, f]);
          }
          for (const [iid, fs] of wantI) { await db.execute('DELETE FROM item_print_functions WHERE item_id = ?', [iid]); for (const f of fs) await db.execute('INSERT INTO item_print_functions (item_id, function_id) VALUES (?,?)', [iid, f]); }
          let opts = 0;       // add-ons that stand for a menu item (subitems) print where that item prints
          for (const m of await map.allMapped('choiceoption')) {
            const mm = /^s\d+_(.+)$/.exec(m.legacy_id); if (!mm) continue;
            const inew = items.get(mm[1]); if (!inew) continue;
            const [fs]: any = await db.execute('SELECT function_id FROM item_print_functions WHERE item_id = ?', [inew]); if (!fs.length) continue;
            await db.execute('DELETE FROM option_print_functions WHERE option_id = ?', [m.new_id]);
            for (const f of fs) await db.execute('INSERT INTO option_print_functions (option_id, function_id) VALUES (?,?)', [m.new_id, f.function_id]);
            opts++;
          }
          rI.notes.push(`${opts} add-ons copied the functions of the menu item they stand for.`);
        }
        rI.notes.push(`${wantI.size} items and ${wantG.size} groups get their functions${skipped ? `; ${skipped} rows skipped (not an order bon, or item / group not imported yet — run the import again once the menu is imported)` : ''}.`);
        sample(rI, { rows: rows.length });
      }
    }
  }

  // ── Tip values (legacy table tips_values) → the tip buttons of the Pay window ──
  {
    const r = blank('tipvalues'); report.entities.push(r);
    const t = findTable(profile, ['tips_values', 'tipsvalues', 'tip_values', 'tipvalues', 'tipsvalue', 'tipvalue']);
    if (!t) r.notes.push('No legacy table found (looked for: tips_values, tipsvalues, tip_values, tipvalues)');
    else {
      r.source = t.name;
      const colNames = t.columns.map((c) => c.name);
      const find = (cands: RegExp[]) => { for (const re of cands) { const c = colNames.find((x) => re.test(x)); if (c) return c; } return undefined; };
      const isNumType = (ty: string) => /int|decimal|numeric|float|double/i.test(ty);
      const valueCol = find([/^tip.*(value|percent|prc|amount)$/i, /(value|percent|prc|amount)/i, /^tip/i])
        ?? t.columns.find((c) => isNumType(c.type) && c.key !== 'PRI' && !/id$/i.test(c.name))?.name;
      const typeCol = find([/(type|kind|ispercent|percent_?flag|isamount)/i]);
      const activeCol = find([/^(active|isactive|enabled)$/i, /active$/i]);
      r.columns = { ...(valueCol ? { value: valueCol } : {}), ...(typeCol ? { type: typeCol } : {}), ...(activeCol ? { active: activeCol } : {}) };
      if (!valueCol) r.notes.push(`Skipped: no value column found. Columns present: ${colNames.join(', ')}`);
      else {
        const rows = await q(`SELECT * FROM \`${t.name}\``); r.found = rows.length;
        const seen = new Set<string>(); let order = 0, assumed = false;
        for (const x of rows) {
          const v = num(x[valueCol]); if (!(v > 0)) { r.skipped++; continue; }
          if (activeCol && !truthy(x[activeCol])) { r.skipped++; continue; }
          // percent unless the column / type says it is an amount
          let type: 'percent' | 'fixed' = 'percent';
          if (/amount|sum|shekel|nis/i.test(valueCol)) type = 'fixed';
          else if (typeCol) { const tv = String(x[typeCol] ?? '').toLowerCase(); if (/fix|amount|sum|nis|₪/.test(tv)) type = 'fixed'; else if (/^(0|false)$/.test(tv) && /ispercent|percent/i.test(typeCol)) type = 'fixed'; }
          else assumed = true;
          if (type === 'percent' && v > 100) type = 'fixed';
          const key = `${type}:${v}`; if (seen.has(key)) { r.skipped++; continue; } seen.add(key);
          let nid = await map.get('tipvalue', key);
          if (nid) { if (!dryRun) await db.execute('UPDATE tip_values SET type=?, value=?, sort_order=?, is_active=1 WHERE id=?', [type, v, order, nid]); r.updated++; }
          else { if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO tip_values (branch_id, type, value, sort_order) VALUES (?,?,?,?)', [branchId, type, v, order]); nid = ins.insertId; } r.created++; }
          order++;
          if (nid) await map.set('tipvalue', key, nid);
          sample(r, { type, value: v });
        }
        await deactivateMissing(r, 'tipvalue', seen, 'tip_values');
        if (assumed) r.notes.push('The table has no percent/amount column, so every value is taken as a percentage of the bill (values above 100 as an amount in ₪). Change it in Back Office → Settings if needed.');
        r.notes.push('These become the tip buttons of the Pay window (Back Office → Settings → Tip buttons).');
      }
    }
  }

  // ── Customers on account (tabclientgroups + tabclients) ───────────────────────────────────────
  // Name comes from tabclients; phone / e-mail / tax id / street live in `address` (tabAddressID).
  // Every customer is imported (platforms with a negative id as INACTIVE); credit limits of 999999+ mean "no limit" (0 here);
  // a non-zero openCredit becomes ONE opening-balance line in the customer ledger (positive = he owes us).
  {
    const rg = blank('customergroups'), rc = blank('customers'); report.entities.push(rg, rc);
    const tg = findTable(profile, ['tabclientgroups']), tc = findTable(profile, ['tabclients']), ta = findTable(profile, ['address']);
    if (!tg || !tc) rc.notes.push('No legacy table found (looked for: tabclientgroups, tabclients)');
    else {
      const has = (t: { columns: { name: string }[] }, c: string) => t.columns.some((x) => x.name.toLowerCase() === c.toLowerCase());
      rg.source = tg.name; rc.source = tc.name;
      // groups
      const grows = await q(`SELECT * FROM \`${tg.name}\``); rg.found = grows.length;
      const gseen = new Set<string>();
      for (const g of grows) {
        const id = str(g.tabClientGroupID), name = str(g.groupPrimeLang, 100); if (!id || !name) { rg.skipped++; continue; }
        const name2 = str(g.groupSecLang, 100) || null, active = truthy(g.groupActive) ? 1 : 0; gseen.add(id);
        let nid = await map.get('customergroup', id);
        if (nid) { if (!dryRun) await db.execute('UPDATE customer_groups SET name=?, name2=?, is_active=? WHERE id=?', [name, name2, active, nid]); rg.updated++; }
        else { if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO customer_groups (branch_id, name, name2, is_active) VALUES (?,?,?,?)', [branchId, name, name2, active]); nid = ins.insertId; } rg.created++; }
        if (nid) await map.set('customergroup', id, nid);
        sample(rg, { name, active: !!active });
      }
      // customers
      const addr = new Map<string, any>();
      if (ta && has(ta, 'addressID')) for (const a of await q(`SELECT * FROM \`${ta.name}\``)) addr.set(str(a.addressID), a);
      const crows = await q(`SELECT * FROM \`${tc.name}\``); rc.found = crows.length;
      const seen = new Set<string>(); let opening = 0, openSum = 0, noLimit = 0, platforms = 0;
      for (const c of crows) {
        const id = str(c.TabClientID), name = str(c.primeLang, 100); if (!id || !name) { rc.skipped++; continue; }
        seen.add(id);
        const a = addr.get(str(c.tabAddressID)) || {};
        const phone = str(a.mobilePhone || a.primPhone || a.secPhone, 50) || null;
        const email = str(a.eMail, 120) || null;
        const taxId = Number(a.idNumber) > 0 ? String(a.idNumber) : null;
        const street = str(a.street, 150) || null;
        const notes = str(a.contactPerson, 255) || null;
        const isPlatform = Number(c.TabClientID) < 0; if (isPlatform) platforms++;
        const active = !isPlatform && truthy(c.Active) && !(c.ArchiveTime && String(c.ArchiveTime) !== '0000-00-00 00:00:00') ? 1 : 0;
        let limit = num(c.creditSumGeneral); if (!(limit > 0) || limit >= 999999) { limit = 0; noLimit++; }
        const gid = c.GroupID != null ? await map.get('customergroup', str(c.GroupID)) : null;
        let nid = await map.get('customer', id);
        if (nid) {
          if (!dryRun) await db.execute('UPDATE tab_clients SET name=?, phone=?, tax_id=?, address=?, email=?, notes=?, credit_limit=?, is_active=?, group_id=? WHERE id=?',
            [name, phone, taxId, street, email, notes, limit, active, gid, nid]);
          rc.updated++;
        } else {
          if (!dryRun) { const [ins]: any = await db.execute('INSERT INTO tab_clients (branch_id, name, phone, tax_id, address, email, notes, credit_limit, doc_mode, lang, is_active, group_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
            [branchId, name, phone, taxId, street, email, notes, limit, 'delivery_note', 'he', active, gid]); nid = ins.insertId; }
          rc.created++;
        }
        if (nid) await map.set('customer', id, nid);
        // opening balance: written once, never overwritten (the ledger is the truth once the customer is used here)
        const oc = num(c.openCredit);
        if (oc && Number.isFinite(oc)) {
          opening++; openSum = Math.round((openSum + oc) * 100) / 100;
          if (nid && !(await map.get('customeropen', id))) {
            if (!dryRun) {
              const [ins]: any = await db.execute("INSERT INTO customer_ledger (branch_id, customer_id, kind, amount, note) VALUES (?,?,?,?,?)",
                [branchId, nid, oc > 0 ? 'charge' : 'adjust', oc, 'יתרת פתיחה (מערכת ישנה)']);
              await map.set('customeropen', id, ins.insertId);
            }
          }
        }
        sample(rc, { name, phone, taxId, limit, active: !!active, opening: oc || 0 });
      }
      await deactivateMissing(rc, 'customer', seen, 'tab_clients');
      rc.notes.push(`${platforms} platform accounts (negative id: Wolt, 10bis…) are imported INACTIVE; ${noLimit} customers have no credit limit (999999 in the old system).`);
      rc.notes.push(`${opening} customers have an opening balance (total ${openSum}), imported once as one ledger line each. All customers get "delivery note" as document type — change per customer in Customers.`);
    }
  }

  // ── Tares (the packages of items sold by weight): tares(taID, taName, tare kg, price) ─────────────
  {
    const rt = blank('tares'); report.entities.push(rt);
    const tt = findTable(profile, ['tares']);
    if (!tt) rt.notes.push('No legacy table found (looked for: tares)');
    else {
      rt.source = tt.name;
      const rows = await q(`SELECT * FROM \`${tt.name}\``); rt.found = rows.length;
      const seen = new Set<string>(); const usedNames = new Set<string>();
      for (const r of rows) {
        const id = str(r.taID), name = str(r.taName, 60), kg = Math.round((Number(String(r.tare ?? '').replace(',', '.')) || 0) * 1000) / 1000, price = num(r.price) || 0;
        if (!id || !name || (kg <= 0 && price <= 0) || usedNames.has(name.toLowerCase())) { rt.skipped++; continue; }
        usedNames.add(name.toLowerCase()); seen.add(id);
        let nid = await map.get('tare', id);
        if (nid) { if (!dryRun) await db.execute('UPDATE tares SET name=?, tare_kg=?, price=? WHERE id=?', [name, kg, price, nid]); rt.updated++; }
        else {
          if (!dryRun) {
            const [same]: any = await db.execute('SELECT id FROM tares WHERE branch_id = ? AND name = ?', [branchId, name]);       // already typed by hand: just link it
            if (same.length) { nid = same[0].id; await db.execute('UPDATE tares SET tare_kg=?, price=? WHERE id=?', [kg, price, nid]); rt.updated++; }
            else { const [ins]: any = await db.execute('INSERT INTO tares (branch_id, name, tare_kg, price) VALUES (?,?,?,?)', [branchId, name, kg, price]); nid = ins.insertId; rt.created++; }
          } else rt.created++;
        }
        if (nid) await map.set('tare', id, nid);
        sample(rt, { name, kg, price });
      }
      await deactivateMissing(rt, 'tare', seen, 'tares');
      if (!dryRun && rt.created > 0) await db.execute('UPDATE branches SET tares_enabled = 1 WHERE id = ?', [branchId]);          // the old system worked with packages
      if (!rows.length) rt.notes.push('The legacy tares table is empty.');
    }
  }

  report.ok = report.entities.some((e) => e.found > 0);
  return report;
}
