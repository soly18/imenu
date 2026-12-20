/** The box a (possibly rotated) table covers on the plan: x/y/width/height are the unrotated rectangle, `deg` turns it around its centre. */
export function rotBox(x: number, y: number, w: number, h: number, deg = 0) {
  const a = ((deg || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const bw = w * c + h * s, bh = w * s + h * c, cx = x + w / 2, cy = y + h / 2;
  return { l: cx - bw / 2, t: cy - bh / 2, r: cx + bw / 2, b: cy + bh / 2 };
}
