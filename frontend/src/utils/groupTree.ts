import { localName } from './localName';

export interface TreeGroup { id: number; parentId?: number | null; sortOrder?: number; namePrimary?: string; [k: string]: any }

const byOrder = (a: TreeGroup, b: TreeGroup) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id;

/** parent id → children, only for parents that exist in the list (an orphan counts as top level) */
export function childMap<T extends TreeGroup>(groups: T[]): Map<number | null, T[]> {
  const ids = new Set(groups.map((g) => g.id));
  const m = new Map<number | null, T[]>();
  for (const g of groups) {
    const p = g.parentId && g.parentId !== g.id && ids.has(g.parentId) ? g.parentId : null;
    (m.get(p) || m.set(p, []).get(p)!).push(g);
  }
  for (const l of m.values()) l.sort(byOrder);
  return m;
}

/** ancestors (top first) ending with the group itself */
export function groupChain<T extends TreeGroup>(groups: T[], id: number | null | undefined): T[] {
  const by = new Map(groups.map((g) => [g.id, g]));
  const out: T[] = [];
  for (let cur = id ? by.get(id) : undefined, n = 0; cur && n < 20; cur = cur.parentId ? by.get(cur.parentId) : undefined, n++) out.unshift(cur);
  return out;
}

/** every group id below `id` (not including it) */
export function descendantIds<T extends TreeGroup>(groups: T[], id: number): Set<number> {
  const kids = childMap(groups); const out = new Set<number>(); const walk = (p: number) => { for (const c of kids.get(p) || []) if (!out.has(c.id)) { out.add(c.id); walk(c.id); } };
  walk(id); return out;
}

/** depth-first list for lists and drop-downs: each group with its depth and a readable "Alcohol › Vodka" label */
export function flatTree<T extends TreeGroup>(groups: T[], lang: string): { g: T; depth: number; label: string }[] {
  const kids = childMap(groups); const out: { g: T; depth: number; label: string }[] = []; const seen = new Set<number>();
  const walk = (p: number | null, depth: number, prefix: string) => {
    for (const g of kids.get(p) || []) {
      if (seen.has(g.id)) continue; seen.add(g.id);
      const label = prefix + localName(g as any, lang);
      out.push({ g, depth, label }); walk(g.id, depth + 1, label + ' › ');
    }
  };
  walk(null, 0, '');
  return out;
}
