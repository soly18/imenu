import fs from 'fs';
import path from 'path';

/**
 * The backend folder (the one with package.json, src/ and assets/), found by walking up from this file. Run with ts-node this file is in
 * backend/src, but the compiled build lives in backend/dist/backend/src, so a fixed number of "..": would point to the wrong place there.
 */
export const BACKEND_ROOT: string = (() => {
  let d = __dirname;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(d, 'package.json')) && fs.existsSync(path.join(d, 'src'))) return d;
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return path.resolve(__dirname, '..');
})();
