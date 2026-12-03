/**
 * Removes a plain background from a photo in the browser (no upload, works offline).
 * Estimates the background colour from the picture's border, floods inwards from the border over every pixel close to that
 * colour, keeps only the main object, softens the edge and trims the empty space. Returns a PNG with a transparent background.
 * Best on plain / white / light backgrounds; busy backgrounds need a hand-made cut-out (upload a transparent PNG).
 */
export type CutResult = { dataUrl: string; removed: number };   // removed = share of the picture that became transparent (0..1)

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image(); if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => res(img); img.onerror = () => rej(new Error('image')); img.src = src;
  });
}

export async function cutOutBackground(src: string, tolerance = 35, max = 640, shadows = false): Promise<CutResult> {
  const img = await load(src);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const W = Math.round(img.width * k), H = Math.round(img.height * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, W, H);
  const id = ctx.getImageData(0, 0, W, H), d = id.data, N = W * H;

  // background colour = median of the border pixels (ignoring already transparent ones)
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const edge = (x: number, y: number) => { const i = (y * W + x) * 4; if (d[i + 3] > 200) { rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]); } };
  for (let x = 0; x < W; x++) { edge(x, 0); edge(x, H - 1); }
  for (let y = 1; y < H - 1; y++) { edge(0, y); edge(W - 1, y); }
  const med = (a: number[]) => (a.length ? a.sort((p, q) => p - q)[a.length >> 1] : 255);
  const br = med(rs), bg = med(gs), bb = med(bs);
  const T = 8 + tolerance * 1.3;                                   // colour distance that still counts as background
  const dist = (i: number) => Math.hypot(d[i * 4] - br, d[i * 4 + 1] - bg, d[i * 4 + 2] - bb);
  // "also remove shadows": darker, neutral copies of a light background colour (a soft shadow under the dish) count as background too
  const lightBg = (br + bg + bb) / 3 > 150;
  const shadowLike = (i: number) => {
    const rr = d[i * 4] / Math.max(1, br), gg = d[i * 4 + 1] / Math.max(1, bg), b2 = d[i * 4 + 2] / Math.max(1, bb);
    const m = (rr + gg + b2) / 3;
    return m > 0.35 && m <= 1.02 && Math.max(Math.abs(rr - m), Math.abs(gg - m), Math.abs(b2 - m)) < 0.07;
  };
  const isBg = (i: number) => d[i * 4 + 3] < 20 || dist(i) <= T || (shadows && lightBg && shadowLike(i));

  // flood fill from the border
  const back = new Uint8Array(N); const q = new Int32Array(N); let qh = 0, qt = 0;
  const push = (i: number) => { if (!back[i] && isBg(i)) { back[i] = 1; q[qt++] = i; } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (qh < qt) {
    const i = q[qh++], x = i % W, y = (i / W) | 0;
    if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W);
  }

  // keep the main object only: drop foreground specks smaller than 4% of the biggest piece
  const lab = new Int32Array(N); const sizes: number[] = [0]; let n = 0;
  for (let s = 0; s < N; s++) {
    if (back[s] || lab[s]) continue;
    n++; let cnt = 0; qh = 0; qt = 0; q[qt++] = s; lab[s] = n;
    while (qh < qt) {
      const i = q[qh++]; cnt++; const x = i % W, y = (i / W) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const j of nb) if (j >= 0 && !back[j] && !lab[j]) { lab[j] = n; q[qt++] = j; }
    }
    sizes[n] = cnt;
  }
  const biggest = Math.max(0, ...sizes);
  const keep = (i: number) => !back[i] && sizes[lab[i]] >= biggest * 0.04;

  // alpha: object = opaque, then shave a 1px halo of background colour off the edge and soften it
  const alpha = new Float32Array(N);
  for (let i = 0; i < N; i++) alpha[i] = keep(i) ? 1 : 0;
  const a2 = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!alpha[i]) continue;
    let touch = false;
    for (let dy = -1; dy <= 1 && !touch; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      if (!alpha[yy * W + xx]) { touch = true; break; }
    }
    a2[i] = touch && dist(i) < T * 1.8 ? 0 : 1;                      // edge pixel that still looks like the background → remove
  }
  const out = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {          // 3×3 average = anti-aliased edge
    let s = 0, m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) { s += a2[yy * W + xx]; m++; } }
    out[y * W + x] = a2[y * W + x] ? Math.min(1, s / m * 1.15) : s / m * 0.6;
  }

  let minX = W, minY = H, maxX = -1, maxY = -1, transparent = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; const a = out[i];
    d[i * 4 + 3] = Math.round(a * 255);
    if (a < 0.03) transparent++;
    if (a > 0.1) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0) return { dataUrl: c.toDataURL('image/png'), removed: 1 };
  ctx.putImageData(id, 0, 0);
  const pad = 6; minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad); maxX = Math.min(W - 1, maxX + pad); maxY = Math.min(H - 1, maxY + pad);
  const o = document.createElement('canvas'); o.width = maxX - minX + 1; o.height = maxY - minY + 1;
  o.getContext('2d')!.drawImage(c, minX, minY, o.width, o.height, 0, 0, o.width, o.height);
  return { dataUrl: o.toDataURL('image/png'), removed: transparent / N };
}
