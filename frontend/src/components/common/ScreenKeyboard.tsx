import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Delete, Keyboard, ChevronDown, ArrowBigUp, CornerDownLeft, Globe } from 'lucide-react';

/**
 * The app's own on-screen keyboard for text fields (Hebrew, English, Arabic, Russian + digits and symbols), so a terminal never depends on the OS keyboard.
 * It is one global piece: every ordinary text field (text, search, e-mail, phone, password, text area) gets it, nothing has to be changed field by field.
 * Number fields keep their own keypad (NumInput). It can be switched off from the header: then only the OS keyboard is used, as before.
 */
const KEY = 'imenu.screenkb';
export const screenKbOn = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
export const setScreenKb = (on: boolean) => { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* private mode */ } window.dispatchEvent(new Event('imenu-screenkb')); };
const subscribe = (cb: () => void) => { window.addEventListener('imenu-screenkb', cb); return () => window.removeEventListener('imenu-screenkb', cb); };
export const useScreenKb = () => useSyncExternalStore(subscribe, screenKbOn);

/** The header button: on-screen keyboard on / off (off = only the OS keyboard). */
export function ScreenKbToggle() {
  const { t } = useTranslation();
  const on = useScreenKb();
  return (
    <button type="button" onClick={() => setScreenKb(!on)} title={t('kb.toggle')} aria-label={t('kb.toggle')} aria-pressed={on}
      className={`w-9 h-9 rounded-lg flex items-center justify-center border ${on ? 'bg-brand-500 border-brand-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-400'}`}><Keyboard className="w-5 h-5" /></button>
  );
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const TEXT_TYPES = new Set(['text', 'search', 'email', 'tel', 'url', 'password', '']);
const OWN_PAD = new Set(['numeric', 'decimal']);          // fields with inputmode numeric / decimal use the number keypad

/** A field the keyboard is for: an editable text field that has no keypad of its own (set data-no-kb on it or a parent to keep it out). */
function eligible(el: EventTarget | null): el is Field {
  if (!(el instanceof HTMLElement) || el.closest('[data-no-kb]')) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (!(el instanceof HTMLInputElement) || el.readOnly || el.disabled || !TEXT_TYPES.has(el.type)) return false;
  const im = el.dataset.kb ? el.dataset.kbIm || '' : el.getAttribute('inputmode') || '';
  return !OWN_PAD.has(im) && (el.dataset.kb !== undefined || im !== 'none');
}
/** Keeps the OS keyboard away from the field (inputmode="none"); the original value is kept to restore it when the keyboard is switched off. */
function claim(el: Field) {
  if (el.dataset.kb !== undefined) return;
  el.dataset.kbIm = el.getAttribute('inputmode') || '';
  el.dataset.kb = '1';
  el.setAttribute('inputmode', 'none');
}
function release(el: Field) {
  if (el.dataset.kb === undefined) return;
  if (el.dataset.kbIm) el.setAttribute('inputmode', el.dataset.kbIm); else el.removeAttribute('inputmode');
  delete el.dataset.kb; delete el.dataset.kbIm;
}

// ── what is typed into the field ────────────────────────────────────────────────────────────────
function nativeSet(el: Field, v: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
}
function fire(el: Field) { el.dispatchEvent(new Event('input', { bubbles: true })); }
function typeText(el: Field, text: string) {
  if (el.maxLength > 0 && el.value.length - ((el.selectionEnd ?? 0) - (el.selectionStart ?? 0)) + text.length > el.maxLength) return;
  try { el.setRangeText(text, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end'); }
  catch { nativeSet(el, el.value + text); }               // fields without a cursor (e-mail)
  fire(el);
}
function backspace(el: Field) {
  try {
    const s = el.selectionStart, e = el.selectionEnd;
    if (s == null || e == null) throw new Error('no cursor');
    if (s === e) { if (s === 0) return; el.setRangeText('', s - 1, s, 'end'); } else el.setRangeText('', s, e, 'end');
  } catch { nativeSet(el, el.value.slice(0, -1)); }
  fire(el);
}
function enter(el: Field) {
  if (el instanceof HTMLTextAreaElement) { typeText(el, '\n'); return; }
  const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
  const go = el.dispatchEvent(new KeyboardEvent('keydown', o));
  el.dispatchEvent(new KeyboardEvent('keypress', o)); el.dispatchEvent(new KeyboardEvent('keyup', o));
  if (go) { const f = el.form; if (f && f.querySelector('button[type=submit], input[type=submit]')) f.requestSubmit(); }
}

// ── layouts ─────────────────────────────────────────────────────────────────────────────────────
const LANGS = ['he', 'en', 'ar', 'ru'] as const;
type Lang = (typeof LANGS)[number];
const LABEL: Record<Lang, string> = { he: 'עב', en: 'EN', ar: 'عر', ru: 'РУ' };
const ROWS: Record<Lang, string[][]> = {
  en: ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].map((r) => r.split('')),
  he: ['קראטוןםפ', 'שדגכעיחלךף', 'זסבהנמצתץ'].map((r) => r.split('')),
  ar: ['ضصثقفغعهخحج', 'شسيبلاتنمكط', 'ئءؤرىةوزظدذ'].map((r) => r.split('')),
  ru: ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбюё'].map((r) => r.split('')),
};
const SYM: string[][] = [
  '1234567890'.split(''),
  ['-', '/', ':', ';', '(', ')', '₪', '&', '@', '"'],
  ['.', ',', '?', '!', "'", '#', '%', '+', '=', '*'],
];
const hasShift = (l: Lang) => l === 'en' || l === 'ru';
const baseLang = (l: string | undefined): Lang => { const b = (l || 'he').slice(0, 2) as Lang; return LANGS.includes(b) ? b : 'he'; };
const LANG_KEY = 'imenu.screenkb.lang';

export default function ScreenKeyboard() {
  const { t, i18n } = useTranslation();
  const on = useScreenKb();
  const [field, setField] = useState<Field | null>(null);
  const [shown, setShown] = useState(false);
  const [lang, setLang] = useState<Lang>(() => { try { const v = localStorage.getItem(LANG_KEY); if (v && LANGS.includes(v as Lang)) return v as Lang; } catch { /* ignore */ } return baseLang(i18n.language); });
  const [sym, setSym] = useState(false);
  const [shift, setShift] = useState<0 | 1 | 2>(0);              // 1 = the next letter, 2 = caps lock
  const panel = useRef<HTMLDivElement>(null);
  const pref = useRef<Lang>(lang);                              // the language the person chose last
  const lastShift = useRef(0);
  const hold = useRef<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>();

  // keep the OS keyboard away from every text field while the on-screen keyboard is on, and give them back when it is switched off
  useEffect(() => {
    const all = () => document.querySelectorAll<Field>('input, textarea');
    if (!on) { all().forEach(release); setShown(false); return; }
    const sweep = (root: ParentNode) => root.querySelectorAll<Field>('input, textarea').forEach((el) => { if (eligible(el)) claim(el); });
    sweep(document);
    const mo = new MutationObserver((ms) => { for (const m of ms) m.addedNodes.forEach((n) => { if (n instanceof HTMLElement) { if (n.matches('input, textarea') && eligible(n)) claim(n as Field); sweep(n); } }); });
    mo.observe(document.body, { childList: true, subtree: true });
    const down = (e: Event) => { if (eligible(e.target)) claim(e.target); };           // before the focus, so the OS keyboard never opens
    const focusin = (e: FocusEvent) => {
      if (!eligible(e.target)) return;
      claim(e.target);
      const f = e.target; setField(f); setShown(true); setSym(f.type === 'tel');
      setLang(f.getAttribute('dir') === 'ltr' && f.type !== 'tel' ? 'en' : pref.current);          // e-mail / codes / URLs: English
      setShift(0);
      requestAnimationFrame(() => f.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    };
    const focusout = () => setTimeout(() => { if (!eligible(document.activeElement)) setShown(false); }, 150);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('focusin', focusin);
    document.addEventListener('focusout', focusout);
    return () => { mo.disconnect(); document.removeEventListener('pointerdown', down, true); document.removeEventListener('focusin', focusin); document.removeEventListener('focusout', focusout); };
  }, [on]);

  // make room: the page (and the dialogs) leave the bottom of the screen to the keyboard
  const open = on && shown && !!field;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!open) { root.style.removeProperty('--kb-h'); document.body.classList.remove('kb-open'); return; }
    const set = () => { root.style.setProperty('--kb-h', `${panel.current?.offsetHeight ?? 0}px`); };
    set(); document.body.classList.add('kb-open');
    const ro = new ResizeObserver(set); if (panel.current) ro.observe(panel.current);
    return () => { ro.disconnect(); root.style.removeProperty('--kb-h'); document.body.classList.remove('kb-open'); };
  }, [open]);

  const letter = useCallback((ch: string) => {
    if (!field) return;
    typeText(field, shift && hasShift(lang) ? ch.toUpperCase() : ch);
    if (shift === 1) setShift(0);
  }, [field, shift, lang]);
  const back = useCallback(() => { if (field) backspace(field); }, [field]);
  const stopHold = () => { clearTimeout(hold.current as any); clearInterval(hold.current as any); };
  const startBack = () => { back(); stopHold(); hold.current = setTimeout(() => { hold.current = setInterval(back, 70); }, 450); };
  useEffect(() => stopHold, []);
  if (!open || !field) return null;

  const rows = sym ? SYM : ROWS[lang];
  const cycleLang = () => { const n = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]; setLang(n); pref.current = n; setSym(false); setShift(0); try { localStorage.setItem(LANG_KEY, n); } catch { /* ignore */ } };
  const onShift = () => { const now = Date.now(); setShift((s) => (s === 2 ? 0 : now - lastShift.current < 400 ? 2 : s === 1 ? 0 : 1)); lastShift.current = now; };
  const isArea = field instanceof HTMLTextAreaElement;
  const key = 'h-11 min-w-0 flex-1 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-lg font-semibold shadow-sm border border-gray-200 dark:border-gray-600 active:bg-gray-200 dark:active:bg-gray-500 select-none touch-manipulation';
  const fn = 'h-11 rounded-lg bg-gray-200 dark:bg-gray-600 text-gray-800 dark:text-gray-100 text-sm font-bold border border-gray-300 dark:border-gray-500 active:bg-gray-300 dark:active:bg-gray-500 select-none touch-manipulation flex items-center justify-center';
  const noFocusLoss = { onMouseDown: (e: React.SyntheticEvent) => e.preventDefault(), onPointerDown: (e: React.SyntheticEvent) => e.preventDefault() };
  return (
    <div ref={panel} dir="ltr" role="group" aria-label={t('kb.title')} {...noFocusLoss}
      className="fixed inset-x-0 bottom-0 z-[100] bg-gray-100 dark:bg-gray-800 border-t border-gray-300 dark:border-gray-600 shadow-[0_-6px_24px_rgba(0,0,0,0.18)] px-1.5 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-3xl space-y-1.5">
        {rows.map((r, i) => (
          <div key={`${lang}${sym}${i}`} className="flex gap-1">
            {i === 2 && !sym && hasShift(lang) && <button type="button" onClick={onShift} aria-pressed={shift > 0} aria-label="Shift" className={`${fn} px-3 flex-[1.4] ${shift ? '!bg-brand-500 !text-white !border-brand-500' : ''}`}><ArrowBigUp className="w-5 h-5" fill={shift === 2 ? 'currentColor' : 'none'} /></button>}
            {r.map((ch) => <button type="button" key={ch} className={key} onClick={() => letter(ch)}>{shift && hasShift(lang) && !sym ? ch.toUpperCase() : ch}</button>)}
            {i === 2 && <button type="button" aria-label={t('kb.backspace')} className={`${fn} px-3 flex-[1.4]`} onPointerDown={startBack} onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold} onClick={(e) => e.preventDefault()}><Delete className="w-5 h-5" /></button>}
          </div>
        ))}
        <div className="flex gap-1">
          <button type="button" className={`${fn} flex-[1.3] px-2`} onClick={() => setSym((s) => !s)}>{sym ? 'abc' : '123'}</button>
          <button type="button" className={`${fn} flex-[1.3] px-2 gap-1`} onClick={cycleLang} aria-label={t('kb.language')}><Globe className="w-4 h-4" />{LABEL[lang]}</button>
          <button type="button" className={`${key} flex-[4]`} onClick={() => field && typeText(field, ' ')} aria-label={t('kb.space')}>&nbsp;</button>
          <button type="button" className={`${key} flex-[0.8]`} onClick={() => field && typeText(field, '.')}>.</button>
          <button type="button" className={`${fn} flex-[1.6] px-2 !bg-brand-500 !text-white !border-brand-500`} onClick={() => { if (field) enter(field); if (!isArea) setShown(false); }} aria-label={isArea ? t('kb.newline') : t('kb.done')}><CornerDownLeft className="w-5 h-5" /></button>
          <button type="button" className={`${fn} flex-[0.9] px-2`} onClick={() => setShown(false)} aria-label={t('kb.hide')}><ChevronDown className="w-5 h-5" /></button>
        </div>
      </div>
    </div>
  );
}
