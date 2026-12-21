import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Camera, Trash2, Scissors, Globe } from 'lucide-react';
import { menuApi } from '@/api';
import { mediaUrl } from '@/api/client';
import { localName } from '@/utils/localName';
import { flatTree, descendantIds } from '@/utils/groupTree';
import { resizeImage, resizeDataUrl } from '@/utils/resizeImage';
import WebImagePicker from './WebImagePicker';
import PrinterPicker, { parseIds } from './PrinterPicker';
import { cutOutBackground } from '@/utils/cutout';
import MenuThumb, { MENU_ICONS } from '@/components/common/MenuThumb';
import NumInput from '@/components/common/NumInput';
import { CourseChips, useCourses } from '@/components/pos/courses';

type Mode = 'groups' | 'items';
const field = 'w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const label = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';

export default function MenuEditor({ mode }: { mode: Mode }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [groupFilter, setGroupFilter] = useState<number | 0>(0);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<any | null>(null);      // existing row, or {} for a new one

  const { data: groups = [] } = useQuery({ queryKey: ['menu-groups-all'], queryFn: () => menuApi.groups(true) });
  const { data: items = [] } = useQuery({ queryKey: ['menu-items-all'], queryFn: () => menuApi.items(undefined, true), enabled: mode === 'items' });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['menu-groups-all'] }); qc.invalidateQueries({ queryKey: ['menu-items-all'] }); qc.invalidateQueries({ queryKey: ['menu'] }); qc.invalidateQueries({ queryKey: ['groups'] }); qc.invalidateQueries({ queryKey: ['items'] }); };

  const tree = flatTree(groups as any[], i18n.language);
  const rows: any[] = mode === 'groups'
    ? tree.map((x) => ({ ...x.g, _depth: x.depth, _path: x.label }))
    : items.filter((i: any) => (!groupFilter || i.groupId === groupFilter) &&
        (!q || [i.namePrimary, i.nameSecondary, i.nameAr, i.nameRu, i.barcode].some((v) => (v || '').toLowerCase().includes(q.toLowerCase()))));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setEditing({})} className="min-h-[44px] px-4 rounded-xl bg-brand-500 text-white font-semibold flex items-center gap-2">
          <Plus className="w-5 h-5" strokeWidth={2} /> {t(mode === 'groups' ? 'menuEditor.newGroup' : 'menuEditor.newItem')}
        </button>
        {mode === 'items' && <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('menuEditor.search')} className={`${field} !w-56`} />
          <select value={groupFilter} onChange={(e) => setGroupFilter(Number(e.target.value))} className={`${field} !w-auto`}>
            <option value={0}>{t('menuEditor.allGroups')}</option>
            {tree.map((x) => <option key={x.g.id} value={x.g.id}>{'\u00a0\u00a0'.repeat(x.depth)}{x.g.namePrimary ? localName(x.g, i18n.language) : x.label}</option>)}
          </select>
        </>}
        <span className="text-sm text-gray-400">{rows.length}</span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r: any) => (
          <button key={r.id} onClick={() => setEditing(r)}
            style={mode === 'groups' && r._depth ? { marginInlineStart: Math.min(r._depth, 3) * 18 } : undefined}
            className={`text-start rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 flex items-center gap-3 hover:border-brand-400 ${r.isActive === false || r.isActive === 0 ? 'opacity-50' : ''}`}>
            <MenuThumb imageUrl={r.imageUrl} icon={r.icon} className="w-14 h-14" iconClass="w-7 h-7" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-gray-900 dark:text-gray-100 truncate">{localName(r, i18n.language)}</span>
              <span className="block text-xs text-gray-400 truncate">
                {mode === 'items' ? `₪${Number(r.price).toFixed(2)} · ${tree.find((x) => x.g.id === r.groupId)?.label || ''}${r.vatShare != null && Number(r.vatShare) === 0 ? ' · ' + t('menuEditor.vatExempt') : ''}` : (r._depth ? r._path : (r.nameSecondary || ''))}
              </span>
            </span>
            {(r.isActive === false || r.isActive === 0) && <span className="text-[10px] px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300">{t('menuEditor.hidden')}</span>}
          </button>
        ))}
        {!rows.length && <p className="text-gray-400 col-span-full py-8 text-center">{t('menuEditor.empty')}</p>}
      </div>

      {editing && <EditDialog mode={mode} row={editing} groups={groups} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </div>
  );
}

function EditDialog({ mode, row, groups, onClose, onSaved }: { mode: Mode; row: any; groups: any[]; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const isNew = !row.id;
  const [f, setF] = useState({
    namePrimary: row.namePrimary || '', nameSecondary: row.nameSecondary || '', nameAr: row.nameAr || '', nameRu: row.nameRu || '',
    icon: row.icon || '', color: row.color || '', parentId: row.parentId || 0, groupId: row.groupId || groups[0]?.id || 0,
    price: row.price ?? '', vatShare: row.vatShare == null ? (row.id ? '100' : '') : String(Number(row.vatShare)), priceTakeaway: row.priceTakeaway ?? '', barcode: row.barcode || '', isActive: row.isActive !== false && row.isActive !== 0,
    isPizza: !!row.isPizza, weightItem: !!row.weightItem, weightPer100: !!row.weightPer100, allowTare: row.allowTare == null ? true : !!row.allowTare, course: (row.course || null) as string | null, pizzaSlices: String(row.pizzaSlices || 8), pizzaPricing: row.pizzaPricing || 'proportional',
  });
  const vatField = (
    <div>
      <span className={label}>{t('menuEditor.vatShare')}</span>
      <div className="flex items-center gap-2 flex-wrap">
        <NumInput className={`${field} !w-24`} dir="ltr" inputMode="decimal" value={f.vatShare} placeholder={mode === 'groups' ? '—' : '100'} onChange={(e) => set('vatShare', e.target.value)} />
        <span className="text-gray-500">%</span>
        {[['100', 'menuEditor.vatFull'], ['50', 'menuEditor.vatHalf'], ['0', 'menuEditor.vatExempt']].map(([v, k]) => (
          <button key={v} type="button" aria-pressed={f.vatShare === v} onClick={() => set('vatShare', v)} title={t('menuEditor.vatExemptHint')}
            className={`min-h-[44px] px-4 rounded-xl border text-sm font-semibold ${f.vatShare === v ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{t(k)}</button>
        ))}
      </div>
      <p className="text-xs text-gray-400 mt-1">{t('menuEditor.vatShareHelp')}</p>
    </div>
  );
  const [image, setImage] = useState<string | null>(row.imageUrl || null);       // saved picture (URL)
  const [pending, setPending] = useState<string | null>(null);                    // new picture (data URL), uploaded on save
  const [removeImg, setRemoveImg] = useState(false);
  const [orig, setOrig] = useState<string | null>(null);                          // the photo as chosen, before any cut-out
  const [pop, setPop] = useState<boolean>(!!row.imagePop);                         // pop-out style on the POS button
  const [tol, setTol] = useState(35);
  const [shadows, setShadows] = useState(false);
  const [cutting, setCutting] = useState(false);
  const [cutNote, setCutNote] = useState<string | null>(null);
  const [webOpen, setWebOpen] = useState(false);
  const { data: optionGroups = [] } = useQuery({ queryKey: ['choice-groups'], queryFn: () => menuApi.choiceGroups(), enabled: mode === 'items' });
  const [optIds, setOptIds] = useState<number[]>(() => String(row.choiceGroupIds || '').split(',').filter(Boolean).map(Number));
  const [functionIds, setFunctionIds] = useState<number[]>(() => parseIds(row.functionIds));
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const kind = mode;
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const courseCfg = useCourses();

  const pick = async (file?: File) => {
    if (!file) return;
    try { const d = await resizeImage(file); setOrig(d); setPending(d); setPop(false); setCutNote(null); setRemoveImg(false); } catch { toast.error(t('menuEditor.err.BAD_IMAGE')); }
  };

  const fromWeb = async (raw: string) => {
    const r = await resizeDataUrl(raw);
    setOrig(r.dataUrl); setPending(r.dataUrl); setPop(mode === 'items' && r.hasAlpha); setCutNote(null); setRemoveImg(false);   // a picture that is already cut out pops out by itself
  };
  const runCut = async (tolerance = tol, sh = shadows) => {
    const src = orig || (pending ?? (image ? mediaUrl(image) : null)); if (!src) return;
    setCutting(true); setCutNote(null);
    try {
      const r = await cutOutBackground(src, tolerance, 640, sh);
      if (!orig) setOrig(src);
      setPending(r.dataUrl); setPop(true); setRemoveImg(false);
      if (r.removed < 0.03) setCutNote(t('menuEditor.cutNothing')); else if (r.removed > 0.93) setCutNote(t('menuEditor.cutTooMuch'));
    } catch { toast.error(t('menuEditor.cutFail')); } finally { setCutting(false); }
  };
  const undoCut = () => { if (orig) { setPending(orig); setPop(false); setCutNote(null); } };

  const save = useMutation({
    mutationFn: async () => {
      const body: any = { ...f, parentId: f.parentId || null, color: f.color || null, icon: f.icon || null, functionIds };
      let id = row.id as number;
      if (mode === 'groups') { if (isNew) id = (await menuApi.createGroup(body)).id; else await menuApi.updateGroup(id, body); }
      else { if (isNew) id = (await menuApi.createItem(body)).id; else await menuApi.updateItem(id, body); }
      if (mode === 'items') await menuApi.setItemChoiceGroups(id, optIds);
      if (pending) await menuApi.uploadImage(kind, id, pending, mode === 'items' && pop);
      else if (removeImg && row.imageUrl) await menuApi.deleteImage(kind, id);
      else if (mode === 'items' && !isNew && row.imageUrl && pop !== !!row.imagePop) await menuApi.setItemPop(id, pop);
    },
    onMutate: () => setBusy(true),
    onSuccess: () => { toast.success(t('menuEditor.saved')); onSaved(); },
    onError: (e: any) => { setBusy(false); toast.error(t(`menuEditor.err.${e?.response?.data?.code}`, { defaultValue: t('menuEditor.err.generic') })); },
  });

  const preview = pending || (removeImg ? null : image);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 w-full sm:max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">
          {isNew ? t(mode === 'groups' ? 'menuEditor.newGroup' : 'menuEditor.newItem') : f.namePrimary}
        </h2>

        {/* picture */}
        <div className="flex items-center gap-4">
          {preview
            ? <img src={preview.startsWith('data:') ? preview : mediaUrl(preview)} alt="" className={pop ? 'w-24 h-24 object-contain rounded-xl bg-[conic-gradient(#e5e7eb_25%,#fff_0_50%,#e5e7eb_0_75%,#fff_0)] bg-[length:14px_14px]' : 'w-24 h-24 object-cover menu-photo'} onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
            : <MenuThumb icon={f.icon} className="w-24 h-24" iconClass="w-10 h-10" />}
          <div className="space-y-2">
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" onClick={() => fileRef.current?.click()} className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <Camera className="w-5 h-5" strokeWidth={1.75} /> {t('menuEditor.photo')}
            </button>
            <button type="button" onClick={() => setWebOpen(true)} className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <Globe className="w-5 h-5" strokeWidth={1.75} /> {t('webImages.button')}
            </button>
            {preview && <button type="button" onClick={() => { setPending(null); setRemoveImg(true); }} className="min-h-[36px] px-3 text-sm text-red-600 flex items-center gap-1">
              <Trash2 className="w-4 h-4" strokeWidth={1.75} /> {t('menuEditor.removePhoto')}</button>}
          </div>
        </div>

        {/* pop-out: cut the background away so the dish rises above its button */}
        {mode === 'items' && preview && (
          <div className="rounded-2xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-gray-800 dark:text-gray-100 min-h-[40px]">
                <input type="checkbox" className="w-5 h-5" checked={pop} onChange={(e) => setPop(e.target.checked)} /> {t('menuEditor.pop')}
              </label>
              <button type="button" disabled={cutting} onClick={() => runCut()} className="min-h-[40px] px-3 rounded-xl border border-brand-500 text-brand-600 dark:text-brand-300 flex items-center gap-2 disabled:opacity-50">
                <Scissors className="w-4 h-4" strokeWidth={1.75} /> {cutting ? '…' : t('menuEditor.cut')}
              </button>
              {orig && pending !== orig && <button type="button" onClick={undoCut} className="min-h-[40px] px-3 text-sm text-gray-600 dark:text-gray-300 underline">{t('menuEditor.cutUndo')}</button>}
            </div>
            <div className="flex items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
              <span className="whitespace-nowrap">{t('menuEditor.cutStrength')}</span>
              <input type="range" min={5} max={90} value={tol} onChange={(e) => setTol(Number(e.target.value))} onPointerUp={() => pending !== orig && runCut(tol)} className="flex-1 accent-brand-500" />
              <label className="flex items-center gap-1.5 whitespace-nowrap"><input type="checkbox" className="w-4 h-4" checked={shadows} onChange={(e) => { setShadows(e.target.checked); if (pending !== orig) runCut(tol, e.target.checked); }} /> {t('menuEditor.cutShadow')}</label>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">{cutNote || t('menuEditor.cutHelp')}</p>
          </div>
        )}

        {/* icon picker */}
        <div>
          <span className={label}>{t('menuEditor.icon')}</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => set('icon', '')} className={`h-11 px-3 rounded-lg text-xs border ${!f.icon ? 'border-brand-500 text-brand-600' : 'border-gray-200 dark:border-gray-600 text-gray-500'}`}>{t('menuEditor.noIcon')}</button>
            {Object.entries(MENU_ICONS).map(([k, Ic]) => (
              <button key={k} type="button" onClick={() => set('icon', k)} aria-label={k}
                className={`w-11 h-11 rounded-lg border flex items-center justify-center ${f.icon === k ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-600' : 'border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300'}`}>
                <Ic className="w-5 h-5" strokeWidth={1.75} />
              </button>
            ))}
          </div>
        </div>

        {/* names */}
        <div className="grid sm:grid-cols-2 gap-3">
          <div><span className={label}>{t('menuEditor.nameHe')}</span><input className={field} dir="rtl" value={f.namePrimary} onChange={(e) => set('namePrimary', e.target.value)} /></div>
          <div><span className={label}>{t('menuEditor.nameEn')}</span><input className={field} dir="ltr" value={f.nameSecondary} onChange={(e) => set('nameSecondary', e.target.value)} /></div>
          <div><span className={label}>{t('menuEditor.nameAr')}</span><input className={field} dir="rtl" value={f.nameAr} onChange={(e) => set('nameAr', e.target.value)} /></div>
          <div><span className={label}>{t('menuEditor.nameRu')}</span><input className={field} dir="ltr" value={f.nameRu} onChange={(e) => set('nameRu', e.target.value)} /></div>
        </div>

        {mode === 'items' ? (
          <div className="grid sm:grid-cols-2 gap-3">
            <div><span className={label}>{t('menuEditor.group')}</span>
              <select className={field} value={f.groupId} onChange={(e) => set('groupId', Number(e.target.value))}>
                {flatTree(groups, i18n.language).map((x) => <option key={x.g.id} value={x.g.id}>{x.label}</option>)}
              </select></div>
            <div><span className={label}>{t('menuEditor.barcode')}</span><input className={field} dir="ltr" value={f.barcode} onChange={(e) => set('barcode', e.target.value)} /></div>
            <div><span className={label}>{t('menuEditor.price')}</span><NumInput className={field} dir="ltr" inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} /></div>
            <div><span className={label}>{t('menuEditor.takeawayPrice')}</span><NumInput className={field} dir="ltr" inputMode="decimal" value={f.priceTakeaway} onChange={(e) => set('priceTakeaway', e.target.value)} /></div>
            <div className="col-span-full">
              <label className="flex items-center gap-2 min-h-[44px] font-semibold text-gray-900 dark:text-gray-100">
                <input type="checkbox" className="w-5 h-5" checked={f.weightItem && !f.isPizza} disabled={f.isPizza} onChange={(e) => set('weightItem', e.target.checked)} /> ⚖️ {t('menuEditor.weightItem')}
              </label>
              <p className="text-xs text-gray-400">{t('menuEditor.weightItemHelp')}</p>
              {f.weightItem && !f.isPizza && (
                <div className="flex items-center gap-2 flex-wrap min-h-[44px]">
                  <span className="text-sm font-semibold text-gray-700 dark:text-gray-200">{t('menuEditor.weightUnit')}</span>
                  {([[false, 'menuEditor.unitKg'], [true, 'menuEditor.unit100']] as const).map(([v, k]) => (
                    <button key={k} type="button" onClick={() => set('weightPer100', v)} aria-pressed={!!f.weightPer100 === v}
                      className={`h-11 px-4 rounded-xl text-sm font-semibold border ${!!f.weightPer100 === v ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300'}`}>{t(k)}</button>))}
                </div>)}
              {f.weightItem && !f.isPizza && (
                <label className="flex items-center gap-2 min-h-[44px] font-semibold text-gray-900 dark:text-gray-100">
                  <input type="checkbox" className="w-5 h-5" checked={f.allowTare} onChange={(e) => set('allowTare', e.target.checked)} /> 📦 {t('menuEditor.allowTare')}
                </label>)}
            </div>
            {(courseCfg.enabled || f.course) && (
              <div className="col-span-full">
                <span className={label}>🍽️ {t('courses.menuField')}</span>
                <CourseChips value={f.course} onChange={(v) => set('course', v)} />
                <p className="text-xs text-gray-400 mt-1">{t('courses.menuHelp')}</p>
              </div>)}
            <div className="col-span-full">{vatField}</div>
            <div className="col-span-full rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-3">
              <label className="flex items-center gap-2 min-h-[44px] font-semibold text-gray-900 dark:text-gray-100">
                <input type="checkbox" className="w-5 h-5" checked={f.isPizza} onChange={(e) => set('isPizza', e.target.checked)} /> 🍕 {t('menuEditor.isPizza')}
              </label>
              {f.isPizza && (
                <div className="grid sm:grid-cols-2 gap-3">
                  <div><span className={label}>{t('menuEditor.pizzaSlices')}</span>
                    <div className="flex gap-2 flex-wrap">
                      {[4, 6, 8, 10, 12].map((n) => <button key={n} type="button" aria-pressed={f.pizzaSlices === String(n)} onClick={() => set('pizzaSlices', String(n))}
                        className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-sm font-semibold ${f.pizzaSlices === String(n) ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{n}</button>)}
                      <NumInput className={`${field} !w-20`} dir="ltr" integer value={f.pizzaSlices} onChange={(e) => set('pizzaSlices', e.target.value.replace(/\D/g, '').slice(0, 2))} />
                    </div></div>
                  <div><span className={label}>{t('menuEditor.pizzaPricing')}</span>
                    <select className={field} value={f.pizzaPricing} onChange={(e) => set('pizzaPricing', e.target.value)}>
                      {['proportional', 'per_part', 'same'].map((m) => <option key={m} value={m}>{t(`menuEditor.pricing.${m}`)}</option>)}
                    </select>
                    <p className="text-xs text-gray-400 mt-1">{t(`menuEditor.pricingHelp.${f.pizzaPricing}`)}</p></div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
          <div><span className={label}>{t('menuEditor.parentGroup')}</span>
            <select className={field} value={f.parentId} onChange={(e) => set('parentId', Number(e.target.value))}>
              <option value={0}>{t('menuEditor.noParent')}</option>
              {flatTree(groups, i18n.language).filter((x) => x.g.id !== row.id && !(row.id && descendantIds(groups, row.id).has(x.g.id))).map((x) => <option key={x.g.id} value={x.g.id}>{x.label}</option>)}
            </select>
            <p className="text-xs text-gray-400 mt-1">{t('menuEditor.parentHelp')}</p></div>
          <div><span className={label}>{t('menuEditor.color')}</span>
            <div className="flex items-center gap-3">
              <input type="color" value={f.color || '#cccccc'} onChange={(e) => set('color', e.target.value)} className="w-14 h-11 rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent" />
              {f.color && <button type="button" onClick={() => set('color', '')} className="text-sm text-gray-500 underline">{t('menuEditor.noIcon')}</button>}
            </div></div>
          </>
        )}

        {mode === 'groups' && (
          <div className="space-y-2">
            {vatField}
            {!isNew && f.vatShare !== '' && (
              <button type="button" disabled={busy} onClick={async () => {
                if (!window.confirm(t('menuEditor.vatApplyConfirm', { share: f.vatShare }))) return;
                try { await menuApi.updateGroup(row.id, { ...f, color: f.color || null, icon: f.icon || null, functionIds }); const r = await menuApi.applyGroupVat(row.id); toast.success(t('printers.applied', { n: r.items })); }
                catch { toast.error(t('menuEditor.err.generic')); }
              }} className="min-h-[44px] px-4 rounded-xl border border-brand-500 text-brand-700 dark:text-brand-300 font-semibold disabled:opacity-50">{t('menuEditor.vatApply')}</button>
            )}
          </div>
        )}
        <PrinterPicker value={functionIds} onChange={setFunctionIds} followLabel={mode === 'groups' ? t('printers.groupHint') : undefined} />
        {mode === 'groups' && !isNew && (
          <button type="button" disabled={busy} onClick={async () => {
            if (!window.confirm(t('printers.applyConfirm'))) return;
            try { await menuApi.updateGroup(row.id, { ...f, color: f.color || null, icon: f.icon || null, functionIds }); const r = await menuApi.applyGroupPrinters(row.id); toast.success(t('printers.applied', { n: r.items })); }
            catch { toast.error(t('menuEditor.err.generic')); }
          }} className="min-h-[44px] px-4 rounded-xl border border-brand-500 text-brand-700 dark:text-brand-300 font-semibold disabled:opacity-50">{t('printers.applyToItems')}</button>
        )}

        {mode === 'items' && optionGroups.length > 0 && (
          <div>
            <span className={label}>{t('choices.attach')}</span>
            <div className="flex flex-wrap gap-2">
              {optionGroups.filter((g: any) => g.isActive || optIds.includes(g.id)).map((g: any) => {
                const on = optIds.includes(g.id);
                return <button key={g.id} type="button" aria-pressed={on} onClick={() => setOptIds((p) => on ? p.filter((x) => x !== g.id) : [...p, g.id])}
                  className={`min-h-[40px] px-3 rounded-full border text-sm ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200'}`}>{g.namePrimary}</button>;
              })}
            </div>
          </div>
        )}

        <label className="flex items-center gap-3 min-h-[44px] text-gray-800 dark:text-gray-100">
          <input type="checkbox" className="w-5 h-5" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} /> {t('menuEditor.visible')}
        </label>

        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('common.cancel')}</button>
          <button onClick={() => save.mutate()} disabled={busy} className="flex-1 min-h-[48px] rounded-xl bg-brand-500 text-white font-semibold disabled:opacity-50">{t('common.save')}</button>
        </div>
      </div>
      {webOpen && <WebImagePicker initialQuery={f.nameSecondary || f.namePrimary} onClose={() => setWebOpen(false)} onPick={fromWeb} />}
    </div>
  );
}
