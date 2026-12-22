import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { coursesApi, type CourseInfo } from '@/api';

/** Does the branch serve table meals in courses? + the catalogue of courses (in serving order). */
export function useCourses() {
  const { data } = useQuery({ queryKey: ['courses'], queryFn: coursesApi.get, staleTime: 60_000 });
  return { enabled: !!data?.enabled, courses: data?.courses ?? [] };
}
export const courseLabel = (courses: CourseInfo[], key: string | null | undefined, lang: string) => {
  const c = courses.find((x) => x.key === key); return c ? ((c.names as any)[lang.slice(0, 2)] || c.names.he) : '';
};
const chip = (on: boolean) => `px-3 min-h-[44px] rounded-xl border-2 text-sm font-semibold ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-200' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`;

/** Chips to pick one course (or "no course" = prints at once): for the item editor and for one line of the order. */
export function CourseChips({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const { courses } = useCourses();
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={!value} onClick={() => onChange(null)} className={chip(!value)}>{t('courses.none')}</button>
      {courses.map((c) => <button key={c.key} type="button" aria-pressed={value === c.key} onClick={() => onChange(c.key)} className={chip(value === c.key)}>{courseLabel(courses, c.key, i18n.language)}</button>)}
    </div>
  );
}

/** A small window to change the course of one dish of the order. */
export function CoursePickModal({ name, value, onClose, onPick }: { name: string; value: string | null; onClose: () => void; onPick: (v: string | null) => void }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-[60] p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-md p-4 max-h-[94dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('courses.pick')}>
        <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">🍽️ {t('courses.pick')} · {name}</h2>
        <div className="mt-3"><CourseChips value={value} onChange={(v) => { onPick(v); onClose(); }} /></div>
        <button type="button" onClick={onClose} className="mt-3 w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
      </div>
    </div>
  );
}

/** Sending a table order that has dishes with a course: for each course, print at once or hold it until it is FIRED. The first course starts as "now", the others as "hold". */
export function CourseSendModal({ lines, onClose, onSend }: { lines: any[]; onClose: () => void; onSend: (hold: string[]) => void }) {
  const { t, i18n } = useTranslation();
  const { courses } = useCourses();
  const present = courses.filter((c) => lines.some((l) => l.course === c.key));
  const noCourse = lines.filter((l) => !l.course).length;
  const [hold, setHold] = useState<string[]>(() => present.slice(1).map((c) => c.key));
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-[60] p-3" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 rounded-3xl w-full max-w-md p-4 max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('courses.sendTitle')}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">🍽️ {t('courses.sendTitle')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{t('courses.sendHelp')}</p>
        <div className="mt-3 space-y-2">
          {present.map((c) => {
            const held = hold.includes(c.key), qty = lines.filter((l) => l.course === c.key).reduce((s, l) => s + Number(l.quantity || 0), 0);
            return (
              <div key={c.key} className="rounded-xl border border-gray-200 dark:border-gray-700 p-2">
                <p className="font-bold text-gray-900 dark:text-gray-100 text-sm px-1">{courseLabel(courses, c.key, i18n.language)} <span className="font-normal text-gray-400">× {Number.isInteger(qty) ? qty : qty.toFixed(3)}</span></p>
                <p className="px-1 text-xs text-gray-500 dark:text-gray-400 truncate">{lines.filter((l) => l.course === c.key).map((l) => l.namePrimary).join(' · ')}</p>
                <div className="grid grid-cols-2 gap-2 mt-1.5">
                  <button type="button" aria-pressed={!held} onClick={() => setHold((h) => h.filter((x) => x !== c.key))} className={chip(!held)}>🖨️ {t('courses.now')}</button>
                  <button type="button" aria-pressed={held} onClick={() => setHold((h) => (h.includes(c.key) ? h : [...h, c.key]))} className={chip(held)}>⏸ {t('courses.hold')}</button>
                </div>
              </div>
            );
          })}
          {noCourse > 0 && <p className="text-xs text-gray-500 dark:text-gray-400 px-1">{t('courses.noCourseNote', { n: noCourse })}</p>}
        </div>
        <div className="grid grid-cols-2 gap-2 mt-4">
          <button type="button" onClick={() => onSend([])} className="min-h-[48px] rounded-xl border-2 border-brand-500 text-brand-700 dark:text-brand-200 font-bold">🖨️ {t('courses.allNow')}</button>
          <button type="button" onClick={() => onSend(hold)} className="min-h-[48px] rounded-xl bg-brand-500 text-white font-bold">{hold.length ? t('courses.sendHold', { n: hold.length }) : t('courses.sendAll')}</button>
        </div>
        <button type="button" onClick={onClose} className="mt-2 w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100">{t('common.cancel')}</button>
      </div>
    </div>
  );
}

/** The held courses of the open order: one big FIRE button per course. */
export function FireBar({ items, busy, onFire }: { items: any[]; busy?: boolean; onFire: (course: string) => void }) {
  const { t, i18n } = useTranslation();
  const { courses } = useCourses();
  const held = courses.map((c) => ({ c, n: items.filter((i) => i.held && !i.isVoided && i.course === c.key).length })).filter((x) => x.n > 0);
  if (!held.length) return null;
  return (
    <div className="px-3 py-2 bg-amber-50 dark:bg-amber-900/20 border-b border-amber-200 dark:border-amber-800">
      <p className="text-xs font-bold text-amber-800 dark:text-amber-200 mb-1">⏸ {t('courses.heldBar')}</p>
      <div className="flex flex-wrap gap-2">
        {held.map(({ c, n }) => (
          <button key={c.key} type="button" disabled={busy} onClick={() => onFire(c.key)} className="min-h-[48px] px-4 rounded-xl bg-red-600 text-white font-bold disabled:opacity-50 active:scale-95">🔥 {t('courses.fire')} · {courseLabel(courses, c.key, i18n.language)} ({n})</button>
        ))}
        {held.length > 1 && <button type="button" disabled={busy} onClick={() => onFire('all')} className="min-h-[48px] px-4 rounded-xl border-2 border-red-600 text-red-700 dark:text-red-300 font-bold disabled:opacity-50">🔥 {t('courses.fireAll')}</button>}
      </div>
    </div>
  );
}
