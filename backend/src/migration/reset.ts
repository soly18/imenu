import { pool } from '../db/connection';

/**
 * Removes what the importer created, so the next import starts clean and can be compared with the old database.
 * Only rows listed in legacy_map are touched — demo data and anything entered by hand stays.
 * A row that real orders still point to cannot be deleted: it is hidden (inactive) and keeps its mapping,
 * so the next import updates it instead of creating a copy.
 */
export async function resetImported(branchId: number, keepUserId: number) {
  const out: Record<string, { deleted: number; kept: number }> = {};
  const [maps]: any = await pool.execute('SELECT entity, legacy_id, new_id FROM legacy_map WHERE branch_id = ?', [branchId]);
  const ids = (e: string) => maps.filter((m: any) => m.entity === e).map((m: any) => m.new_id as number);
  const unmap = (e: string, id: number) => pool.execute('DELETE FROM legacy_map WHERE branch_id = ? AND entity = ? AND new_id = ?', [branchId, e, id]);
  const isFk = (e: any) => e?.errno === 1451 || e?.errno === 1217;

  const run = async (entity: string, table: string, softCol: string | null, protect: number[] = []) => {
    const r = (out[entity] = { deleted: 0, kept: 0 });
    for (const id of ids(entity)) {
      if (protect.includes(id)) { r.kept++; continue; }
      try { await pool.execute(`DELETE FROM \`${table}\` WHERE id = ?`, [id]); await unmap(entity, id); r.deleted++; }
      catch (e: any) {
        if (!isFk(e)) throw e;
        if (softCol) await pool.execute(`UPDATE \`${table}\` SET \`${softCol}\` = 0 WHERE id = ?`, [id]);
        r.kept++;
      }
    }
  };

  // children before parents
  await run('printfunction', 'print_functions', 'is_active');
  await run('printer', 'printers', 'is_active');
  await run('terminal', 'terminals', 'is_active');
  await run('tipvalue', 'tip_values', 'is_active');
  await run('choiceoption', 'choice_options', 'is_active');
  await run('choicegroup', 'choice_groups', 'is_active');
  await run('item', 'menu_items', 'is_active');
  await run('group', 'menu_groups', 'is_active');
  await run('table', 'tables', 'is_active');
  // a floor plan is removed only when it has no tables left
  await run('zone', 'floor_plans', null);
  await run('employee', 'employees', 'is_active', [keepUserId]);
  return out;
}
