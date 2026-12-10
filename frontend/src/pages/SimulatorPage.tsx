import { useState } from 'react';
import { Link } from 'react-router-dom';

const PRESETS: { name: string; w: number; h: number }[] = [
  { name: 'Novo VM100', w: 360, h: 720 },
  { name: 'Phone 390×844', w: 390, h: 844 },
  { name: 'Small 320×640', w: 320, h: 640 },
  { name: 'Tablet 768×1024', w: 768, h: 1024 },
  { name: 'Tablet landscape 1024×768', w: 1024, h: 768 },
];

/** Dev tool: shows the app inside a frame of any size, so a handheld screen can be previewed on a desktop browser. */
export default function SimulatorPage() {
  const [w, setW] = useState(() => Number(localStorage.getItem('imenu.sim.w')) || 360);
  const [h, setH] = useState(() => Number(localStorage.getItem('imenu.sim.h')) || 720);
  const [path, setPath] = useState('/tables');
  const [key, setKey] = useState(0);
  const [zoom, setZoom] = useState(1);
  const set = (nw: number, nh: number) => { setW(nw); setH(nh); try { localStorage.setItem('imenu.sim.w', String(nw)); localStorage.setItem('imenu.sim.h', String(nh)); } catch { /* ignore */ } };
  const cls = 'h-10 px-3 rounded-lg border border-gray-300 bg-white text-sm';
  return (
    <div className="min-h-screen bg-gray-200 text-gray-900 p-4" dir="ltr">
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Link to="/dashboard" className={`${cls} flex items-center font-semibold`}>← App</Link>
        {PRESETS.map((p) => <button key={p.name} type="button" onClick={() => set(p.w, p.h)} className={`h-10 px-3 rounded-lg border text-sm ${p.w === w && p.h === h ? 'bg-gray-900 border-gray-900 text-white' : 'border-gray-300 bg-white'}`}>{p.name}</button>)}
        <label className="flex items-center gap-1 text-sm">W<input type="number" value={w} onChange={(e) => set(Number(e.target.value) || 320, h)} className={`${cls} w-20`} /></label>
        <label className="flex items-center gap-1 text-sm">H<input type="number" value={h} onChange={(e) => set(w, Number(e.target.value) || 480)} className={`${cls} w-20`} /></label>
        <button type="button" onClick={() => set(h, w)} className={cls}>⟳ Rotate</button>
        <label className="flex items-center gap-1 text-sm">Zoom
          <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className={cls}>{[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => <option key={z} value={z}>{z * 100}%</option>)}</select>
        </label>
        <input value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setKey((k) => k + 1)} className={`${cls} w-40`} placeholder="/pos" />
        <button type="button" onClick={() => setKey((k) => k + 1)} className={cls}>Go / reload</button>
      </div>
      <p className="text-xs text-gray-600 mb-3">The frame is {w}×{h} CSS pixels — the same width the app sees on a device with that viewport. Touch, the keypad and the layout breakpoints behave as on the device (sign in inside the frame once).</p>
      <div style={{ width: w * zoom + 24, height: h * zoom + 24 }} className="rounded-[28px] bg-black p-3 shadow-2xl">
        <iframe key={key} title="simulator" src={path || '/'} style={{ width: w, height: h, transform: `scale(${zoom})`, transformOrigin: 'top left' }} className="bg-white rounded-xl border-0" />
      </div>
    </div>
  );
}
