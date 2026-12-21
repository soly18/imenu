/**
 * Demo preparation for one business: health report of its menu, tidy-up, demo floor plan and demo staff.
 *
 *   npx ts-node src/db/demo-setup.ts --branch 2 [--fix-dudu-name] [--no-tidy] [--no-floor] [--no-staff]
 *
 * - report : business name, groups with item counts, items without a picture / picture file missing, items priced 0
 * - tidy   : hides groups with no items, orders groups by number of items (biggest first)
 * - floor  : 10 tables (4 columns) in the first floor plan, only if it has none
 * - staff  : manager / cashier / waiter with random PINs (printed once; existing codes are left alone)
 * It never deletes anything and can be run again.
 */
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { pool } from './connection';
import { UPLOAD_DIR } from '../uploads';

const arg = (k: string): string | undefined => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const flag = (k: string) => process.argv.includes(`--${k}`);
const hasHebrew = (s: string) => /[\u0590-\u05FF]/.test(s || '');
const DUDU = 'קונדיטוריה דודו אוטמזגין פטיסרי';

async function main() {
  const branch = Number(arg('branch')); if (!branch) { console.error('--branch <business number> is required'); process.exit(1); }
  const [[b]]: any = await pool.execute('SELECT id, name, legal_name FROM branches WHERE id = ?', [branch]);
  if (!b) { console.error('No such business'); process.exit(1); }
  if (flag('fix-dudu-name')) { await pool.execute('UPDATE branches SET legal_name = ? WHERE id = ?', [DUDU, branch]); b.legal_name = DUDU; console.log('legal name set'); }
  console.log(`\nBusiness ${b.id}: name="${b.name}"  legal name has Hebrew letters: ${hasHebrew(b.legal_name) ? 'YES' : 'NO (garbled — run again with --fix-dudu-name)'}  (${[...b.legal_name].length} chars)`);

  // ── report ──
  const [groups]: any = await pool.execute(
    `SELECT g.id, g.name_primary, g.parent_id, g.is_active, g.sort_order,
            (SELECT COUNT(*) FROM menu_items i WHERE i.group_id = g.id AND i.is_active = 1) AS n
       FROM menu_groups g WHERE g.branch_id = ? ORDER BY g.sort_order, g.id`, [branch]);
  const [items]: any = await pool.execute(
    `SELECT i.id, i.name_primary, i.price, i.image_url, i.is_active FROM menu_items i JOIN menu_groups g ON g.id = i.group_id WHERE g.branch_id = ?`, [branch]);
  const noPic = items.filter((i: any) => !i.image_url);
  const missingFile = items.filter((i: any) => i.image_url && !fs.existsSync(path.join(UPLOAD_DIR, i.image_url.replace(/^\/uploads\//, ''))));
  const zero = items.filter((i: any) => Number(i.price) === 0 && i.is_active);
  const badName = items.filter((i: any) => !i.name_primary || /\?{3,}|Ã|×/.test(i.name_primary));
  console.log(`Menu: ${groups.length} groups, ${items.length} items (${items.filter((i: any) => i.is_active).length} active)`);
  console.log(`  without picture: ${noPic.length} · picture file missing on disk: ${missingFile.length} · priced 0: ${zero.length} · suspicious names: ${badName.length}`);
  const sample = items.filter((i: any) => hasHebrew(i.name_primary)).length;
  console.log(`  items whose name has Hebrew letters: ${sample}/${items.length}`);
  const prices = items.map((i: any) => Number(i.price)).filter((p: number) => p > 0).sort((a: number, c: number) => a - c);
  if (prices.length) console.log(`  prices: min ₪${prices[0]}, median ₪${prices[Math.floor(prices.length / 2)]}, max ₪${prices[prices.length - 1]}`);

  // ── tidy ──
  if (!flag('no-tidy')) {
    const kids = (id: number) => groups.filter((g: any) => g.parent_id === id);
    const total = (g: any): number => g.n + kids(g.id).reduce((s: number, k: any) => s + total(k), 0);
    let hidden = 0;
    for (const g of groups) if (total(g) === 0 && g.is_active) { await pool.execute('UPDATE menu_groups SET is_active = 0 WHERE id = ?', [g.id]); hidden++; }
    const order = (list: any[]) => [...list].sort((a, c) => total(c) - total(a) || a.id - c.id);
    let o = 0;
    for (const g of order(groups.filter((x: any) => !x.parent_id))) { await pool.execute('UPDATE menu_groups SET sort_order = ? WHERE id = ?', [o++, g.id]); let k = 0; for (const c of order(kids(g.id))) await pool.execute('UPDATE menu_groups SET sort_order = ? WHERE id = ?', [k++, c.id]); }
    console.log(`Tidy: ${hidden} empty group(s) hidden, groups ordered by size`);
  }

  // ── demo floor ──
  if (!flag('no-floor')) {
    let [[fp]]: any = await pool.execute('SELECT id FROM floor_plans WHERE branch_id = ? AND is_active = 1 ORDER BY id LIMIT 1', [branch]);
    if (!fp) { const [r]: any = await pool.execute(`INSERT INTO floor_plans (branch_id, name) VALUES (?, 'Main Hall')`, [branch]); fp = { id: r.insertId }; }
    const [[c]]: any = await pool.execute('SELECT COUNT(*) AS n FROM tables WHERE floor_plan_id = ?', [fp.id]);
    if (c.n === 0) {
      for (let i = 0; i < 10; i++) {
        const col = i % 4, row = Math.floor(i / 4), round = i >= 8;
        await pool.execute('INSERT INTO tables (floor_plan_id, label, shape, pos_x, pos_y, width, height, capacity) VALUES (?, ?, ?, ?, ?, 90, 90, ?)',
          [fp.id, String(i + 1), round ? 'circle' : 'rect', 40 + col * 130, 40 + row * 130, i < 4 ? 2 : i < 8 ? 4 : 6]);
      }
      console.log('Floor: 10 demo tables created (1-4 for two, 5-8 for four, 9-10 round for six)');
    } else console.log(`Floor: already has ${c.n} tables, left alone`);
  }

  // ── demo staff ──
  if (!flag('no-staff')) {
    const [used]: any = await pool.execute('SELECT pin FROM employees WHERE branch_id = ?', [branch]);
    const taken = async (p: string) => { for (const e of used) if (await bcrypt.compare(p, e.pin)) return true; return false; };
    for (const [suffix, role, first, last] of [['MGR', 'manager', 'דמו', 'מנהל'], ['CSH', 'cashier', 'דמו', 'קופאי'], ['WTR', 'waiter', 'דמו', 'מלצר']] as const) {
      const code = `B${branch}-${suffix}`;
      const [ex]: any = await pool.execute('SELECT id FROM employees WHERE code = ?', [code]);
      if (ex.length) { console.log(`Staff ${code}: exists (PIN unchanged)`); continue; }
      let pin = ''; do { pin = String(Math.floor(1000 + Math.random() * 9000)); } while (await taken(pin));
      const hash = await bcrypt.hash(pin, 10); used.push({ pin: hash });
      await pool.execute('INSERT INTO employees (branch_id, code, first_name, last_name, role, pin) VALUES (?, ?, ?, ?, ?, ?)', [branch, code, first, last, role, hash]);
      console.log(`Staff ${code} (${role}) PIN: ${pin}`);
    }
  }
  await pool.end();
}
main().catch((e) => { console.error('❌', e.message || e); process.exit(1); });
