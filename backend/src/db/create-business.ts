/**
 * Creates a new business (a branch with its own staff, menu, tables and settings) next to the existing ones.
 *
 *   npx ts-node src/db/create-business.ts --name "קונדיטוריה דודו אוטמזגין פטיסרי" --english "Dudu Otmazgin Patisserie" [--admin-pin 1234] [--vat 18] [--address "..."] [--phone "..."] [--tax-id "..."]
 *
 * It creates: the business, a first terminal, an administrator (code B<number>-ADM) and an empty floor plan "Main Hall".
 * Sign in with the administrator's PIN and the business number printed at the end (login screen → 🌐 server → Business number).
 */
import bcrypt from 'bcryptjs';
import { pool } from './connection';
import { copyMessagingSettings } from './template';

const arg = (k: string): string | undefined => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const name = arg('name'); if (!name) { console.error('--name "<business name>" is required'); process.exit(1); }
  const pin = arg('admin-pin') || String(Math.floor(1000 + Math.random() * 9000));
  if (!/^\d{4,6}$/.test(pin)) { console.error('--admin-pin must be 4-6 digits'); process.exit(1); }
  const vat = Number(arg('vat') ?? 18);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [dup]: any = await conn.execute('SELECT id FROM branches WHERE name = ?', [name]);
    if (dup.length) { console.error(`A business named "${name}" already exists (number ${dup[0].id}).`); await conn.rollback(); process.exit(1); }
    const [b]: any = await conn.execute(
      `INSERT INTO branches (name, legal_name, address, phone, tax_id, primary_lang, secondary_lang, vat_rate) VALUES (?, ?, ?, ?, ?, 'he', 'en', ?)`,
      [arg('english') || name, name, arg('address') || null, arg('phone') || null, arg('tax-id') || null, vat]);
    const id = b.insertId;
    await conn.execute(`INSERT INTO terminals (branch_id, name) VALUES (?, 'Cashier 1')`, [id]);
    await conn.execute(`INSERT INTO employees (branch_id, code, first_name, last_name, role, pin) VALUES (?, ?, 'Admin', 'User', 'admin', ?)`, [id, `B${id}-ADM`, await bcrypt.hash(pin, 10)]);
    await conn.execute(`INSERT INTO floor_plans (branch_id, name) VALUES (?, 'Main Hall')`, [id]);
    await conn.commit();
    const tpl = Number(arg('template') ?? 1);   // new businesses start with the template business's Pulseem + mail-server settings (--template 0 = none)
    const copied = tpl > 0 ? await copyMessagingSettings(tpl, id) : { copied: false, columns: 0 };
    console.log(`\n✅ Business created: "${name}"`);
    console.log(`   Business number: ${id}`);
    console.log(copied.copied ? `   Pulseem + mail-server settings copied from business ${tpl}` : '   (no messaging settings copied)');
    console.log(`   Administrator PIN: ${pin}   (change it in Back Office → Employees)`);
    console.log(`\nNext: import the menu →  npx ts-node src/db/import-woo-menu.ts --branch ${id} --site https://duduoutmezgine.com --list`);
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); await pool.end(); }
}
main().catch((e) => { console.error('❌', e.message || e); process.exit(1); });
