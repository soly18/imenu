/**
 * Imports a menu from a WooCommerce web shop (categories → menu groups, products → items with price and picture).
 *
 *   --branch 2 --site https://duduoutmezgine.com --list                 shows the categories of the shop (id, name, products) and stops
 *   --branch 2 --site https://duduoutmezgine.com --only 12,15,40        imports these categories (and their sub-categories)
 *   --branch 2 --site https://duduoutmezgine.com --all                  imports every category
 *   extra:  --lang he | en        language of the names (WPML "lang" parameter; default: the shop's own)
 *           --second en           also fetch the names in a second language into the secondary name
 *           --no-images           skip pictures      --dry   show what would be done, write nothing
 *           --include-out-of-stock   items that are out of stock are imported as inactive (default: skipped)
 *
 * Safe to run again: items are matched by their code (W<product id>); price, name and picture are refreshed, nothing is duplicated.
 * Uses only the shop's public store API (wp-json/wc/store/v1): the same data the shop shows to every visitor.
 */
import fs from 'fs';
import path from 'path';
import { pool } from './connection';
import { MENU_IMG_DIR } from '../uploads';

const flag = (k: string) => process.argv.includes(`--${k}`);
const arg = (k: string): string | undefined => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const COLORS = ['#F59E0B', '#EF4444', '#10B981', '#3B82F6', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316', '#84CC16', '#6366F1'];

const decode = (s: any) => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as any)[n]).replace(/\s+/g, ' ').trim();

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { headers: { 'User-Agent': 'iMenu25-menu-import', Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${url}`);
  return { body: await r.json(), pages: Number(r.headers.get('x-wp-totalpages') || 1) };
}
async function getAll(site: string, what: 'products' | 'products/categories', lang?: string): Promise<any[]> {
  const out: any[] = []; let page = 1, pages = 1;
  do {
    const { body, pages: p } = await getJson(`${site}/wp-json/wc/store/v1/${what}?per_page=100&page=${page}${lang ? `&lang=${lang}` : ''}`);
    out.push(...body); pages = p; page++;
  } while (page <= pages);
  return out;
}
const baseName = (src: string) => decodeURIComponent((src || '').split('/').pop() || '').replace(/-\d+x\d+(?=\.\w+$)/, '').replace(/\.\w+$/, '').toLowerCase();
const price = (p: any): number | null => {
  const pr = p.prices || {}, mu = Number(pr.currency_minor_unit ?? 2);
  const raw = pr.price_range?.min_amount ?? pr.price;
  if (raw == null || raw === '') return null;
  return Math.round(Number(raw)) / Math.pow(10, mu);
};

/**
 * Is the price per unit or by weight? Read from the shop's own price text (price_html / price suffix / a "unit" attribute):
 *   "… / ק"ג", "לק"ג", "per kg"                      → price per kilo           → sold by weight, price as is
 *   a single amount "… / 100 גרם"                    → price per 100 g          → sold by weight, priced per 100 g
 *   unit price + a "/ 100 גרם" reference beside it    → legal reference price    → sold by unit (the usual pastry-shop case)
 */
function soldBy(p: any): { weight: boolean; factor: number; per100: boolean; why: string } {
  const html = String(p.price_html || '').replace(/<del[\s\S]*?<\/del>/gi, ' ');
  const amounts = (html.match(/woocommerce-Price-amount/g) || []).length || 1;
  const txt = decode(html + ' ' + (p.prices?.price_suffix || '') + ' ' + (p.attributes || []).filter((a: any) => /unit|יחידת|מידה|measure/i.test(a.name)).map((a: any) => (a.terms || []).map((t: any) => t.name).join(' ')).join(' '));
  if (/(?:\/|\bper\b|\bלכל\b|\bל-?)\s*(?:1\s*)?(?:ק["״']?ג|קילו(?:גרם)?|kg|kilo(?:gram)?s?)(?![\p{L}])/iu.test(txt)) return { weight: true, factor: 1, per100: false, why: 'price per kg' };
  if (/\/\s*100\s*(?:גרם|ג'|gr?|grams?)/i.test(txt) && amounts <= 1) return { weight: true, factor: 1, per100: true, why: 'price per 100 g' };
  return { weight: false, factor: 1, per100: false, why: '' };
}
/** the shop's reference price per 100 g shown beside a unit price (e.g. "₪22.50 / 100 גרם"), or null */
function per100Ref(p: any): number | null {
  // the shop prints it in the description as a paragraph like "16.67 ₪/100 גרם" (the digits may come before or after the words)
  const t = decode(`${p.price_html || ''} ${p.short_description || ''} ${p.description || ''}`);
  const m = t.match(/.{0,16}100\s*(?:גרם|g\b).{0,16}/i);
  if (!m) return null;
  const nums = (m[0].replace(/100\s*(?:גרם|g\b)/i, ' ').match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n > 0 && n < 5000);
  return nums.length === 1 ? nums[0] : null;
}
/** a built-in outline icon that fits a group name (used when the group has no photo) */
function iconFor(name: string, slug = ''): string {
  const t = `${name} ${slug}`.toLowerCase();
  const rules: [RegExp, string][] = [[/גלידה|ice.?cream|sorbet|סורבה/, 'ice-cream'], [/קפה|coffee|קפסול|capsule/, 'coffee'], [/מארז|box|gift|מתנ/, 'gift'], [/עוגי|cookie|מקרון|macaron|ביסקוויט|biscuit|שוקולד|chocolate|praline|פרלין/, 'cookie'],
    [/קיש|quiche|פאי|pie|מלוח|savory|טארט|tart/, 'utensils'], [/עוג|cake|torte|טורט|קינוח|dessert|פטיסרי|patisserie|pastr|מאפ|שמרים|yeast|bites|bite/, 'cake']];
  for (const [re, ic] of rules) if (re.test(t)) return ic;
  return 'star';
}

async function savePicture(url: string, id: number, prefix = 'i'): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'iMenu25-menu-import' } });
    if (!r.ok) return null;
    const type = (r.headers.get('content-type') || '').split(';')[0], ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('jpeg') || type.includes('jpg') ? 'jpg' : null;
    if (!ext) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (!buf.length || buf.length > 1_500_000) return null;
    const file = `${prefix}-${id}-${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(MENU_IMG_DIR, file), buf);
    return `/uploads/menu/${file}`;
  } catch { return null; }
}

async function main() {
  const site = (arg('site') || '').replace(/\/+$/, ''), branch = Number(arg('branch')), lang = arg('lang'), second = arg('second');
  if (!/^https?:\/\//.test(site) || !(branch > 0)) { console.error('usage: --branch <business number> --site https://shop.example.com (--list | --all | --only id,id)'); process.exit(1); }
  const cats: any[] = await getAll(site, 'products/categories', lang);
  if (flag('list')) {
    for (const c of cats.sort((a, b) => a.parent - b.parent || a.id - b.id)) console.log(`${String(c.id).padStart(6)}  ${c.parent ? '   └ ' : ''}${decode(c.name)}  (${c.count} products)  [${c.slug}]`);
    console.log(`\n${cats.length} categories. Import with --only <id,id,...> or --all`); return;
  }
  const only = (arg('only') || '').split(',').map((x) => Number(x)).filter(Boolean);
  if (!flag('all') && !only.length) { console.error('choose categories: --only <id,id,...> or --all (see --list)'); process.exit(1); }
  // chosen categories + all their descendants
  const chosen = new Set<number>(flag('all') ? cats.map((c) => c.id) : only);
  for (let grew = true; grew;) { grew = false; for (const c of cats) if (c.parent && chosen.has(c.parent) && !chosen.has(c.id)) { chosen.add(c.id); grew = true; } }
  const depth = (c: any): number => (c.parent ? 1 + depth(cats.find((x) => x.id === c.parent) || { parent: 0 }) : 0);

  console.log('Reading the shop…');
  const products = (await getAll(site, 'products', lang)).filter((p) => p.categories?.some((c: any) => chosen.has(c.id)));
  const alt = new Map<string, any>();
  if (second) for (const p of await getAll(site, 'products', second)) { alt.set(String(p.sku || '') || baseName(p.images?.[0]?.src), p); }
  console.log(`${products.length} products in ${chosen.size} categories.`);

  const [[b]]: any = await pool.execute('SELECT id, name, vat_rate FROM branches WHERE id = ?', [branch]);
  if (!b) { console.error(`No business with number ${branch}.`); process.exit(1); }
  const vat = Number(b.vat_rate);
  // --reset-weight: put every imported item (code W…) back to the shop's own state — by unit, price as the shop shows it — before the run decides again
  if (flag('reset-weight')) { await pool.execute("UPDATE menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id SET mi.weight_item = 0, mi.weight_per100 = 0 WHERE mg.branch_id = ? AND mi.code LIKE 'W%'", [branch]); console.log('Weight settings of imported items reset.'); }
  const idList = (k: string) => new Set((arg(k) || '').split(',').map((x) => Number(x)).filter(Boolean));
  const weightIds = idList('weight'), unitOnly = idList('unit'), weightRef = idList('weight-ref'), wmax = Number(arg('weight-max') ?? 6), wcount = new Map<number, number>();
  const weightKg = new Map<number, number>((arg('weight-kg') || '').split(',').map((x) => x.split(':').map(Number)).filter((a) => a[0] > 0 && a[1] > 0).map((a) => [a[0], a[1]] as [number, number]));   // --weight 123,456 forces by-weight, --unit 123 forces by-unit

  // each product goes to its deepest chosen category
  const put = new Map<number, any[]>();
  for (const p of products) {
    const cs = p.categories.filter((c: any) => chosen.has(c.id)).map((c: any) => cats.find((x) => x.id === c.id)).filter(Boolean);
    cs.sort((x: any, y: any) => depth(y) - depth(x));
    (put.get(cs[0].id) || put.set(cs[0].id, []).get(cs[0].id)!).push(p);
  }
  // a group is kept when it holds products itself or through a sub-group
  const keep = new Set<number>();
  for (const id of put.keys()) { let c = cats.find((x) => x.id === id); while (c) { keep.add(c.id); c = c.parent ? cats.find((x) => x.id === c.parent) : null; } }
  const groups = cats.filter((c) => keep.has(c.id)).sort((a, b) => depth(a) - depth(b) || a.id - b.id);
  const nItems = [...put.values()].reduce((n, l) => n + l.length, 0);
  console.log(`→ ${groups.length} groups, ${nItems} items for "${b.name}" (business ${branch}).`);
  if (flag('dry')) { for (const g of groups) console.log(`   ${'  '.repeat(depth(g))}${decode(g.name)}  (${put.get(g.id)?.length || 0})`); return; }

  const gid = new Map<number, number>(); let kg = 0, n100 = 0, units = 0, gi = 0, made = 0, updated = 0, pics = 0, skipped = 0;
  for (const c of groups) {
    const name = decode(c.name).slice(0, 200), parent = c.parent && gid.has(c.parent) ? gid.get(c.parent)! : null;
    const [ex]: any = await pool.execute('SELECT id FROM menu_groups WHERE branch_id = ? AND name_primary = ? AND parent_id <=> ?', [branch, name, parent]);
    if (ex.length) gid.set(c.id, ex[0].id);
    else { const [r]: any = await pool.execute('INSERT INTO menu_groups (branch_id, name_primary, sort_order, color, parent_id) VALUES (?, ?, ?, ?, ?)', [branch, name, gi, COLORS[gi % COLORS.length], parent]); gid.set(c.id, r.insertId); }
    gi++;
  }
  for (const [catId, list] of put) {
    let order = 0;
    for (const p of list) {
      const code = `W${p.id}`, pr = price(p), inStock = p.is_in_stock !== false;
      if (!inStock && !flag('include-out-of-stock')) { skipped++; continue; }
      const nm = decode(p.name).slice(0, 200), a = alt.get(String(p.sku || '') || baseName(p.images?.[0]?.src)), en = a ? decode(a.name).slice(0, 200) : null;
      const sb = soldBy(p), forced = weightIds.has(p.id);
      let per100 = sb.per100 && !forced;
      let byKg = (sb.weight || forced) && !unitOnly.has(p.id), unitPrice = pr == null ? pr : Math.round(pr * (forced ? 1 : sb.factor) * 100) / 100;
      // --weight-ref <category ids>: the first few products of those categories become by-weight items, priced per kilo from the shop's "per 100 g" reference price
      const ref = weightRef.has(catId) && (wcount.get(catId) || 0) < wmax ? per100Ref(p) : null;
      if (ref != null && !unitOnly.has(p.id)) { byKg = true; per100 = true; unitPrice = ref; wcount.set(catId, (wcount.get(catId) || 0) + 1); }
      // --weight-kg 163:180,176:350 → the first --weight-max products of that category are sold by weight at that price per kilo (for shops that publish no weight data)
      else if (weightKg.has(catId) && (wcount.get(catId) || 0) < wmax && !unitOnly.has(p.id)) { byKg = true; unitPrice = weightKg.get(catId)!; wcount.set(catId, (wcount.get(catId) || 0) + 1); }
      if (byKg) { kg++; if (per100) n100++; } else units++;
      const range = p.prices?.price_range ? `${Number(p.prices.price_range.min_amount) / 100}–${Number(p.prices.price_range.max_amount) / 100}` : null;
      const [ex]: any = await pool.execute('SELECT mi.id, mi.image_url, mi.weight_item FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mg.branch_id = ? AND mi.code = ?', [branch, code]);
      let itemId: number, hadImg = false;
      const active = pr != null && inStock ? 1 : 0;
      if (ex.length) {
        itemId = ex[0].id; hadImg = !!ex[0].image_url;
        if (ex[0].weight_item && !byKg) { byKg = true; unitPrice = null as any; }   // already set up by weight: keep its per-kilo price
        await pool.execute('UPDATE menu_items SET group_id = ?, name_primary = ?, name_secondary = COALESCE(?, name_secondary), price = COALESCE(?, price), description = ?, is_active = ?, weight_item = GREATEST(weight_item, ?), weight_per100 = IF(? = 1, 1, weight_per100), legacy_locked = 1 WHERE id = ?', [gid.get(catId)!, nm, en, unitPrice, range ? `₪${range}` : null, active, byKg ? 1 : 0, byKg && per100 ? 1 : 0, itemId]); updated++;
      } else {
        const [r]: any = await pool.execute('INSERT INTO menu_items (group_id, code, name_primary, name_secondary, description, price, vat_rate, vat_share, is_active, weight_item, weight_per100, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, 100, ?, ?, ?, ?)', [gid.get(catId)!, code, nm, en, range ? `₪${range}` : null, unitPrice ?? 0, vat, active, byKg ? 1 : 0, byKg && per100 ? 1 : 0, order]); itemId = r.insertId; made++;
      }
      order++;
      const img = p.images?.[0]; const src = img?.thumbnail || img?.src;
      if (!flag('no-images') && src && !hadImg) { const u = await savePicture(src, itemId); if (u) { await pool.execute('UPDATE menu_items SET image_url = ? WHERE id = ?', [u, itemId]); pics++; } }
      if ((made + updated) % 25 === 0) console.log(`   …${made + updated}/${nItems}`);
    }
  }
  // group pictures (the category's own photo, else the first dish's photo — copied, so deleting one never breaks the other) and an icon
  let gpics = 0;
  for (const c of groups) {
    const id = gid.get(c.id)!;
    const [[g]]: any = await pool.execute('SELECT image_url, icon FROM menu_groups WHERE id = ?', [id]);
    let url: string | null = g.image_url;
    if (!url && !flag('no-images')) {
      if (c.image?.src) url = await savePicture(c.image.thumbnail || c.image.src, id, 'g');
      if (!url) {
        const [[it]]: any = await pool.execute('SELECT image_url FROM menu_items WHERE group_id = ? AND image_url IS NOT NULL AND is_active = 1 ORDER BY sort_order, id LIMIT 1', [id]);
        if (it?.image_url) { const f = path.basename(it.image_url), ext = path.extname(f), nf = `g-${id}-${Date.now()}${ext}`; try { fs.copyFileSync(path.join(MENU_IMG_DIR, f), path.join(MENU_IMG_DIR, nf)); url = `/uploads/menu/${nf}`; } catch { /* no picture */ } }
      }
      if (url) gpics++;
    }
    await pool.execute('UPDATE menu_groups SET image_url = ?, icon = COALESCE(icon, ?) WHERE id = ?', [url, iconFor(decode(c.name), c.slug), id]);
  }
  console.log(`\nGroups: ${gpics} got a picture, all have an icon.  Sold by weight: ${kg}${n100 ? ` (${n100} priced per 100 g)` : ''} · by unit: ${units}.`);
  if (!kg) console.log('   (the shop prices everything per unit; a "/ 100 g" beside a unit price is only a reference. Use --weight <id,id> if some items must be weighed at the counter.)');
  console.log(`\n✅ Done: ${made} items created, ${updated} refreshed, ${pics} pictures, ${skipped} out-of-stock skipped.`);
  console.log('Check the prices in Back Office → Menu: web-shop prices are for online ordering and may differ from the counter.');
}
main().catch((e) => { console.error('❌', e.message || e); process.exit(1); }).finally(() => pool.end());
