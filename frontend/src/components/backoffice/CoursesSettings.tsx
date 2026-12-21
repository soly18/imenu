import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { coursesApi } from '@/api';
import { useCourses, courseLabel } from '@/components/pos/courses';

/** Setting: does the branch serve table meals in courses (starter, main, dessert…) with hold / FIRE? */
export default function CoursesSettings() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { enabled, courses } = useCourses();
  const save = useMutation({ mutationFn: (v: boolean) => coursesApi.save(v), onSuccess: () => { qc.invalidateQueries({ queryKey: ['courses'] }); toast.success('✓'); } });
  return (
    <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-xl mb-4">
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">🍽️ {t('courses.title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('courses.help')}</p>
      <button type="button" role="switch" aria-checked={enabled} disabled={save.isPending} onClick={() => save.mutate(!enabled)}
        className="w-full flex items-center justify-between gap-3 min-h-[52px] px-4 rounded-xl border-2 border-gray-200 dark:border-gray-600 text-start">
        <span>
          <span className="block font-semibold text-gray-900 dark:text-gray-100">{t('courses.enabled')}</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400">{enabled ? t('courses.enabledOn') : t('courses.enabledOff')}</span>
        </span>
        <span className={`relative w-12 h-7 rounded-full flex-shrink-0 transition-colors ${enabled ? 'bg-brand-600' : 'bg-gray-300 dark:bg-gray-600'}`}>
          <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${enabled ? 'start-[1.375rem]' : 'start-0.5'}`} />
        </span>
      </button>
      {enabled && <>
        <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">{t('courses.list')}</p>
        <div className="flex flex-wrap gap-1.5">{courses.map((c, i) => <span key={c.key} className="px-2.5 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-xs text-gray-700 dark:text-gray-200">{i + 1}. {courseLabel(courses, c.key, i18n.language)}</span>)}</div>
      </>}
    </div>
  );
}
