import { useState } from 'react';

const BRANDS: Record<string, { name: string; short: string; color: string }> = {
  phone: { name: 'Phone', short: '☎', color: '#475569' },
  counter: { name: 'Counter', short: '🏪', color: '#475569' },
  wolt: { name: 'Wolt', short: 'W', color: '#009de0' },
  '10bis': { name: '10bis', short: '10', color: '#ff5a1f' },
  mishloha: { name: 'Mishloha', short: 'M', color: '#e11d48' },
  zaprest: { name: 'Zap-rest', short: 'Z', color: '#f59e0b' },
  valuecard: { name: 'Valuecard', short: 'V', color: '#7c3aed' },
  goodi: { name: 'Goodi', short: 'G', color: '#16a34a' },
  gizra: { name: 'Gizra', short: 'Gz', color: '#0d9488' },
  hadj: { name: 'Hadj', short: 'H', color: '#b45309' },
  site: { name: 'Site', short: '🌐', color: '#4f46e5' },
  test: { name: 'Test', short: 'T', color: '#6b7280' },
};
export const brandName = (code: string) => BRANDS[code]?.name ?? code;

/** The provider's logo: a file /logos/<code>.png if one was put in the app's public/logos folder, else a coloured badge. */
export default function SourceLogo({ code, size = 32 }: { code: string; size?: number }) {
  const [bad, setBad] = useState(false);
  const b = BRANDS[code] ?? { name: code, short: code.slice(0, 2).toUpperCase(), color: '#6b7280' };
  if (!bad) return <img src={`/logos/${code}.png`} alt={b.name} title={b.name} width={size} height={size} onError={() => setBad(true)} className="rounded-lg object-contain bg-white shrink-0" style={{ width: size, height: size }} />;
  return <span title={b.name} className="rounded-lg inline-flex items-center justify-center font-bold text-white shrink-0" style={{ width: size, height: size, background: b.color, fontSize: size * 0.42 }}>{b.short}</span>;
}
