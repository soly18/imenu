import type React from "react";
/** The box a (possibly rotated) table covers on the plan: x/y/width/height are the unrotated rectangle, `deg` turns it around its centre. */
export function rotBox(x: number, y: number, w: number, h: number, deg = 0) {
  const a = ((deg || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const bw = w * c + h * s, bh = w * s + h * c, cx = x + w / 2, cy = y + h / 2;
  return { l: cx - bw / 2, t: cy - bh / 2, r: cx + bw / 2, b: cy + bh / 2 };
}

export const PATTERNS = ['none', 'dots', 'grid', 'lines', 'diagonal', 'checker', 'wood', 'tiles'] as const;
export const ZONE_COLORS = ['', '#f3f4f6', '#fef3c7', '#dcfce7', '#dbeafe', '#fce7f3', '#ede9fe', '#e7d3b5', '#cbd5e1', '#1f2937'];

/** The look of a zone: its colour plus a pattern drawn over it (the pattern is a soft dark overlay, so it works on any colour). */
export function zoneStyle(bgColor?: string | null, pattern?: string | null): React.CSSProperties {
  const c = (a: number) => `rgba(0,0,0,${a})`;
  const base: React.CSSProperties = bgColor ? { backgroundColor: bgColor } : {};
  switch (pattern) {
    case 'dots': return { ...base, backgroundImage: `radial-gradient(circle, ${c(0.22)} 1px, transparent 1px)`, backgroundSize: '20px 20px' };
    case 'grid': return { ...base, backgroundImage: `linear-gradient(${c(0.09)} 1px, transparent 1px), linear-gradient(90deg, ${c(0.09)} 1px, transparent 1px)`, backgroundSize: '40px 40px' };
    case 'lines': return { ...base, backgroundImage: `repeating-linear-gradient(0deg, ${c(0.08)} 0 1px, transparent 1px 28px)` };
    case 'diagonal': return { ...base, backgroundImage: `repeating-linear-gradient(45deg, ${c(0.07)} 0 2px, transparent 2px 16px)` };
    case 'checker': return { ...base, backgroundImage: `conic-gradient(${c(0.08)} 25%, transparent 0 50%, ${c(0.08)} 0 75%, transparent 0)`, backgroundSize: '64px 64px' };
    case 'wood': return { ...base, backgroundImage: `repeating-linear-gradient(90deg, ${c(0.07)} 0 2px, transparent 2px 46px), repeating-linear-gradient(0deg, rgba(120,70,20,0.07) 0 1px, transparent 1px 10px)` };
    case 'tiles': return { ...base, backgroundImage: `linear-gradient(${c(0.14)} 2px, transparent 2px), linear-gradient(90deg, ${c(0.14)} 2px, transparent 2px)`, backgroundSize: '64px 64px' };
    default: return base;
  }
}

/** Objects that can be put on the floor next to the tables. `box` ones are drawn as a coloured shape, the others as a picture. */
export interface DecorKind { key: string; emoji?: string; box?: 'solid' | 'soft' | 'round' | 'text'; color?: string; w: number; h: number; group: 'seat' | 'green' | 'room' | 'equip' }
export const DECOR: DecorKind[] = [
  { key: 'chair', w: 28, h: 28, group: 'seat', color: '#a16207' },
  { key: 'sofa', emoji: '🛋️', w: 120, h: 52, group: 'seat' },
  { key: 'plant', emoji: '🪴', w: 40, h: 40, group: 'green' },
  { key: 'tree', emoji: '🌳', w: 72, h: 72, group: 'green' },
  { key: 'fountain', emoji: '⛲', w: 64, h: 64, group: 'green' },
  { key: 'wall', box: 'solid', color: '#6b7280', w: 220, h: 12, group: 'room' },
  { key: 'door', box: 'solid', color: '#92400e', w: 70, h: 10, group: 'room' },
  { key: 'window', box: 'soft', color: '#7dd3fc', w: 90, h: 10, group: 'room' },
  { key: 'pillar', box: 'round', color: '#9ca3af', w: 32, h: 32, group: 'room' },
  { key: 'stairs', emoji: '🪜', w: 60, h: 80, group: 'room' },
  { key: 'wc', emoji: '🚻', w: 44, h: 44, group: 'room' },
  { key: 'rug', box: 'soft', color: '#f9a8d4', w: 170, h: 120, group: 'room' },
  { key: 'stage', box: 'soft', color: '#c4b5fd', w: 200, h: 100, emoji: '🎤', group: 'room' },
  { key: 'bar', box: 'solid', color: '#92400e', emoji: '🍸', w: 240, h: 60, group: 'equip' },
  { key: 'cashier', emoji: '💳', w: 64, h: 44, group: 'equip' },
  { key: 'coffee', emoji: '☕', w: 40, h: 40, group: 'equip' },
  { key: 'fridge', emoji: '🧊', w: 50, h: 50, group: 'equip' },
  { key: 'tv', emoji: '📺', w: 56, h: 34, group: 'equip' },
  { key: 'piano', emoji: '🎹', w: 84, h: 60, group: 'equip' },
  { key: 'text', box: 'text', w: 140, h: 32, group: 'room' },
];
export const decorOf = (key?: string | null) => DECOR.find((d) => d.key === key);

/**
 * Chairs round a table (one per seat), as new decor objects: on the two long sides of a rectangle (the ends too for a long table),
 * evenly round a circle; the backrest looks away from the table. The table's own turn is applied to every chair.
 */
export function chairsAround(t: { x: number; y: number; width: number; height: number; capacity: number; shape: string; rotation?: number }, size = 28, gap = 4) {
  const n = Math.max(0, Math.min(24, t.capacity)), cx = t.x + t.width / 2, cy = t.y + t.height / 2, th = ((t.rotation || 0) * Math.PI) / 180;
  const local: { lx: number; ly: number; rot: number }[] = [];       // relative to the centre of the unturned table; rot: backrest direction (0 = up)
  if (t.shape === 'circle') {
    const r = Math.max(t.width, t.height) / 2 + gap + size / 2;
    for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI - Math.PI / 2; local.push({ lx: r * Math.cos(a) * (t.width / Math.max(t.width, t.height)), ly: r * Math.sin(a) * (t.height / Math.max(t.width, t.height)), rot: (a * 180) / Math.PI + 90 }); }
  } else {
    const long = t.width >= t.height, ends = n >= 6 && Math.max(t.width, t.height) >= 1.6 * Math.min(t.width, t.height) ? 2 : 0;
    const sideN = n - ends, a = Math.ceil(sideN / 2), b = sideN - a;          // a chairs on one long side, b on the other, one at each end
    const L = long ? t.width : t.height, S = long ? t.height : t.width;       // L: the long side, S: the short one
    const along = (k: number, m: number) => -L / 2 + ((k + 0.5) * L) / m;
    const put = (lx: number, ly: number, rot: number) => local.push(long ? { lx, ly, rot } : { lx: ly, ly: lx, rot: rot + 270 });   // a tall table is a wide one turned a quarter
    for (let k = 0; k < a; k++) put(along(k, a), -(S / 2 + gap + size / 2), 0);
    for (let k = 0; k < b; k++) put(along(k, b), S / 2 + gap + size / 2, 180);
    if (ends) { put(-(L / 2 + gap + size / 2), 0, 270); put(L / 2 + gap + size / 2, 0, 90); }
  }
  return local.map(({ lx, ly, rot }) => {
    const x = cx + lx * Math.cos(th) - ly * Math.sin(th), y = cy + lx * Math.sin(th) + ly * Math.cos(th);
    return { x: Math.max(0, Math.round(x - size / 2)), y: Math.max(0, Math.round(y - size / 2)), width: size, height: size, rotation: ((Math.round(rot + (t.rotation || 0)) % 360) + 360) % 360 };
  });
}
