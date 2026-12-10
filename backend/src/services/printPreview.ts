import zlib from 'zlib';
import { pool } from '../db/connection';

/**
 * Dev tool: show the real bon on screen instead of (or besides) sending it to a printer.
 * Every print job goes through sendToPrinter(); in preview mode its ESC/POS raster is decoded back to the very bitmap that would be
 * printed and kept as a PNG in a small in-memory ring, which the app's "print preview" window displays.
 *   off  — real printing only        also — print and keep a preview        only — no printer needed, just the preview
 */
export type PreviewMode = 'off' | 'also' | 'only';
export type Preview = { id: number; at: string; address: string; width: number; height: number; png: Buffer };

const ring: Preview[] = [];          // ids are timestamps (always increasing, also across server restarts), so the screen can never mix up an old bon with a new one
const MAX = 40;
let cache: { mode: PreviewMode; at: number } = { mode: 'off', at: 0 };

export async function getMode(): Promise<PreviewMode> {
  if (Date.now() - cache.at < 2000) return cache.mode;
  try {
    const [r]: any = await pool.execute("SELECT value FROM app_flags WHERE name = 'print_preview'");
    const v = r[0]?.value; cache = { mode: v === 'also' || v === 'only' ? v : 'off', at: Date.now() };
  } catch { cache = { mode: cache.mode, at: Date.now() }; }
  return cache.mode;
}
export async function setMode(mode: PreviewMode): Promise<void> {
  await pool.execute("INSERT INTO app_flags (name, value) VALUES ('print_preview', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [mode]);
  cache = { mode, at: Date.now() };
}

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (b: Buffer) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type: string, data: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32BE(data.length, 0); h.write(type, 4, 'ascii'); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([h.subarray(4), data])), 0); return Buffer.concat([h, data, c]); };

/** 1-bit PNG (black dots on white) from rows of packed bits where 1 = black, as ESC/POS raster uses. */
export function bitsToPng(width: number, height: number, bits: Buffer): Buffer {
  const bpr = Math.ceil(width / 8), raw = Buffer.alloc((bpr + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (bpr + 1)] = 0; for (let x = 0; x < bpr; x++) raw[y * (bpr + 1) + 1 + x] = ~bits[y * bpr + x] & 255; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 1; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Pull the raster bands (GS v 0) out of an ESC/POS job and stack them into one picture. */
export function decodeRaster(data: Buffer): { width: number; height: number; bits: Buffer } | null {
  const bands: { bpr: number; rows: number; buf: Buffer }[] = [];
  for (let i = 0; i < data.length - 8;) {
    if (data[i] === 0x1d && data[i + 1] === 0x76 && data[i + 2] === 0x30) {
      const bpr = data[i + 4] | (data[i + 5] << 8), rows = data[i + 6] | (data[i + 7] << 8), len = bpr * rows;
      bands.push({ bpr, rows, buf: data.subarray(i + 8, i + 8 + len) }); i += 8 + len;
    } else i++;
  }
  if (!bands.length) return null;
  const bpr = bands[0].bpr, height = bands.reduce((a, b) => a + b.rows, 0);
  return { width: bpr * 8, height, bits: Buffer.concat(bands.map((b) => b.buf)) };
}

/** Called by sendToPrinter for every job when preview is on. */
export function capture(address: string, data: Buffer): void {
  const img = decodeRaster(data); if (!img) return;
  ring.unshift({ id: Math.max(Date.now(), (ring[0]?.id ?? 0) + 1), at: new Date().toISOString(), address, width: img.width, height: img.height, png: bitsToPng(img.width, img.height, img.bits) });
  if (ring.length > MAX) ring.length = MAX;
}
export const list = () => ring.map(({ png, ...m }) => m);
export const get = (id: number) => ring.find((p) => p.id === id);
export const lastId = () => (ring[0]?.id ?? 0);
