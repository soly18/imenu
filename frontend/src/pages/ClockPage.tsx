import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { attendanceApi, type ShiftState } from '@/api';
import ThemeSwitcher from '@/components/common/ThemeSwitcher';

const fmtSince = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const dur = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

/**
 * The time clock: no sign-in. The PIN says who it is; the screen then offers only what fits: Enter the shift when he is out, Exit when he is in.
 * (A fingerprint terminal will do the same job through POST /api/attendance/device-punch.)
 */
export default function ClockPage() {
  const { t, i18n } = useTranslation();
  const [pin, setPin] = useState('');
  const [who, setWho] = useState<ShiftState | null>(null);
  const [done, setDone] = useState<{ action: 'in' | 'out'; name: string; time: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(i); }, []);
  useEffect(() => { if (!done) return; const x = setTimeout(() => { setDone(null); }, 5000); return () => clearTimeout(x); }, [done]);
  void now;

  const reset = () => { setPin(''); setWho(null); setErr(''); };
  const key = (k: string) => { setErr(''); if (k === 'DEL') setPin((p) => p.slice(0, -1)); else if (pin.length < 6) setPin((p) => p + k); };
  const errText = (e: any) => (!e?.response ? t('att.offline') : e.response.status === 429 ? t('att.tooMany') : e.response.data?.code === 'DEVICE_PENDING' ? t('att.devicePending') : t('att.badPin'));

  const identify = async () => {
    if (!pin || busy) return;
    setBusy(true); setErr('');
    try { setWho(await attendanceApi.identify(pin)); } catch (e: any) { setErr(errText(e)); setPin(''); } finally { setBusy(false); }
  };
  const go = async (action: 'in' | 'out') => {
    setBusy(true);
    try { const r = await attendanceApi.punch(pin, action); setDone({ action: r.action, name: r.state.name, time: r.time }); reset(); }
    catch (e: any) { if (e?.response?.status === 409 && e.response.data?.state) setWho(e.response.data.state); else { setErr(errText(e)); reset(); } }
    finally { setBusy(false); }
  };

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'DEL', '0', 'OK'];
  const big = 'w-full min-h-[72px] rounded-2xl text-xl font-bold text-white disabled:opacity-60';
  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-700 to-brand-900 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-800 rounded-3xl shadow-2xl p-8 w-full max-w-sm">
        <div className="text-center mb-5">
          <div className="text-4xl font-bold text-brand-600 dark:text-brand-400 mb-1">iMenu<span className="text-brand-400">25</span></div>
          <p className="text-lg font-semibold text-gray-800 dark:text-gray-100">{t('att.title')}</p>
          <p className="text-3xl font-bold tabular-nums text-gray-900 dark:text-gray-100 mt-1" dir="ltr">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</p>
        </div>

        {done && (
          <div className={`mb-4 rounded-2xl p-4 text-center ${done.action === 'in' ? 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200' : 'bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-200'}`}>
            <div className="text-lg font-bold">{done.action === 'in' ? t('att.enteredOk') : t('att.exitedOk')}</div>
            <div>{done.name} · <bdi>{fmtSince(done.time)}</bdi></div>
          </div>
        )}

        {who ? (
          <div className="space-y-3">
            <div className="text-center">
              <div className="text-xl font-bold text-gray-900 dark:text-gray-100">{who.name}</div>
              <div className="text-sm text-gray-600 dark:text-gray-300">
                {who.inShift && who.since ? <>{t('att.inSince', { time: fmtSince(who.since) })} · <bdi dir="ltr">{dur(who.since)}</bdi></> : t('att.notInShift')}
              </div>
            </div>
            {who.inShift
              ? <button type="button" disabled={busy} onClick={() => go('out')} className={`${big} bg-red-600 hover:bg-red-700`}>{t('att.exitShift')}</button>
              : <button type="button" disabled={busy} onClick={() => go('in')} className={`${big} bg-green-600 hover:bg-green-700`}>{t('att.enterShift')}</button>}
            <button type="button" onClick={reset} className="w-full min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 font-semibold">{t('common.cancel')}</button>
          </div>
        ) : (
          <>
            <p className="text-center text-sm text-gray-500 dark:text-gray-400 mb-3">{t('att.enterPin')}</p>
            <div className="flex justify-center gap-3 mb-4 h-8 items-center">
              {Array.from({ length: Math.max(pin.length, 4) }).map((_, i) => <div key={i} className={`w-4 h-4 rounded-full ${i < pin.length ? 'bg-brand-500 scale-110' : 'bg-gray-200 dark:bg-gray-600'}`} />)}
            </div>
            {err && <div className="mb-3 rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-100 text-sm p-3 text-center">{err}</div>}
            <div className="grid grid-cols-3 gap-3">
              {keys.map((k) => (
                <button key={k} disabled={busy} onClick={() => (k === 'OK' ? identify() : key(k))}
                  className={`pin-key ${k === 'OK' ? '!bg-brand-500 !text-white hover:!bg-brand-600' : k === 'DEL' ? 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 text-base' : 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100'}`}>
                  {k === 'DEL' ? '⌫' : k}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="flex justify-center gap-2 mt-6">
          {(['he', 'en', 'ar', 'ru'] as const).map((lng) => (
            <button key={lng} onClick={() => i18n.changeLanguage(lng)} className={`px-3 py-1 rounded-full text-xs font-medium ${i18n.language === lng ? 'bg-brand-500 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>{lng.toUpperCase()}</button>
          ))}
        </div>
        <div className="flex items-center justify-between mt-4">
          <Link to="/login" className="text-sm text-brand-600 dark:text-brand-300 underline">{t('att.toLogin')}</Link>
          <ThemeSwitcher compact />
        </div>
      </div>
    </div>
  );
}
