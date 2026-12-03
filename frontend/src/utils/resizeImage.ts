/** Shrinks a photo in the browser (max side 640 px, JPEG) so uploads stay small and POS buttons stay fast. */
export function resizeImage(file: File, max = 640, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const ctx = c.getContext('2d'); if (!ctx) { URL.revokeObjectURL(url); return reject(new Error('canvas')); }
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    img.src = url;
  });
}

/** Same as resizeImage but for a picture that is already a data URL (e.g. downloaded from the web). Pictures with transparency stay PNG. */
export function resizeDataUrl(src: string, max = 640, quality = 0.82): Promise<{ dataUrl: string; hasAlpha: boolean }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      const ctx = c.getContext('2d', { willReadFrequently: true }); if (!ctx) return reject(new Error('canvas'));
      ctx.drawImage(img, 0, 0, c.width, c.height);
      let hasAlpha = false;
      if (/^data:image\/svg/.test(src)) hasAlpha = true;   // icons are transparent
      else if (/^data:image\/(png|webp|gif)/.test(src)) {
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < d.length; i += 4 * 7) if (d[i] < 245) { hasAlpha = true; break; }
      }
      if (hasAlpha) return resolve({ dataUrl: c.toDataURL('image/png'), hasAlpha });
      const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
      const octx = o.getContext('2d')!; octx.fillStyle = '#fff'; octx.fillRect(0, 0, o.width, o.height); octx.drawImage(c, 0, 0);
      resolve({ dataUrl: o.toDataURL('image/jpeg', quality), hasAlpha });
    };
    img.onerror = () => reject(new Error('image'));
    img.src = src;
  });
}
