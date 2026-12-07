import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { documentsApi, type DocType } from '@/api';

const TYPES: DocType[] = ['receipt', 'invoice_receipt', 'invoice', 'delivery_note'];
const NEEDS_CUSTOMER: Record<DocType, boolean> = { receipt: false, invoice_receipt: false, invoice: true, delivery_note: true };
const inp = 'w-full min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';

/** After a payment: choose the document(s) for the customer, where to print each, or send it by SMS / WhatsApp. */
export default function DocumentsModal({ orderId, orderNo, onClose }: { orderId: number; orderNo?: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const lang = i18n.language.slice(0, 2);
  const { data: st } = useQuery({ queryKey: ['doc-settings'], queryFn: documentsApi.settings });
  const { data: docs = [] } = useQuery({ queryKey: ['order-docs', orderId], queryFn: () => documentsApi.list(orderId) });
  const [cust, setCust] = useState({ name: '', taxId: '', phone: '' });
  const [pick, setPick] = useState<DocType | null>(null);
  const [printer, setPrinter] = useState<Record<number, number>>({});
  const refresh = () => qc.invalidateQueries({ queryKey: ['order-docs', orderId] });

  const issue = useMutation({
    mutationFn: (type: DocType) => documentsApi.issue({ orderId, type, lang, customer: cust }),
    onSuccess: () => { refresh(); setPick(null); toast.success(t('docs.issued')); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'CUSTOMER_REQUIRED' ? t('docs.needCustomer') : t('common.error')),
  });
  const print = useMutation({
    mutationFn: ({ id, pid }: { id: number; pid?: number }) => documentsApi.print(id, pid),
    onSuccess: () => toast.success(t('docs.printed')),
    onError: (e: any) => toast.error(e?.response?.data?.code === 'NO_PRINTER' ? t('docs.choosePrinter') : (e?.response?.data?.message || t('common.error'))),
  });
  const send = useMutation({
    mutationFn: ({ id, ch }: { id: number; ch: 'sms' | 'whatsapp' }) => documentsApi.send(id, ch, cust.phone),
    onSuccess: () => { refresh(); toast.success(t('docs.sent')); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'BAD_PHONE' ? t('docs.badPhone') : `${t('docs.sendFailed')}${e?.response?.data?.response ? ': ' + String(e.response.data.response).slice(0, 120) : ''}`),
  });

  const enabled = TYPES.filter((x) => st?.types.find((y) => y.type === x)?.enabled !== false);
  const btn = 'min-h-[56px] rounded-2xl border-2 text-base font-semibold px-3 active:scale-[0.98]';

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end md:items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 w-full max-w-lg rounded-2xl p-5 space-y-4 max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">✅ {t('docs.title')}</h2>
          {orderNo && <p className="text-sm text-gray-500">{t('docs.order', { n: orderNo })}</p>}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {enabled.map((x) => (
            <button key={x} type="button" aria-pressed={pick === x} title={t('docs.issueHint')}
              onClick={() => { if (NEEDS_CUSTOMER[x]) setPick(pick === x ? null : x); else issue.mutate(x); }}
              disabled={issue.isPending}
              className={`${btn} ${pick === x ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>
              {t(`docs.type.${x}`)}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <input className={inp} value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} placeholder={t('docs.customerName')} />
          <div className="grid grid-cols-2 gap-2">
            <input className={inp} dir="ltr" inputMode="numeric" value={cust.taxId} onChange={(e) => setCust({ ...cust, taxId: e.target.value })} placeholder={t('docs.taxId')} />
            <input className={inp} dir="ltr" inputMode="tel" value={cust.phone} onChange={(e) => setCust({ ...cust, phone: e.target.value })} placeholder={t('docs.phone')} />
          </div>
          {pick && (
            <button type="button" disabled={issue.isPending || !cust.name.trim()} onClick={() => issue.mutate(pick)}
              className="w-full min-h-[52px] rounded-2xl bg-brand-500 text-white font-semibold text-lg disabled:opacity-40">{t('docs.issue', { name: t(`docs.type.${pick}`) })}</button>
          )}
        </div>

        {docs.map((d) => {
          const set = st?.types.find((y) => y.type === d.type);
          const pid = printer[d.id] ?? set?.printerId ?? st?.printers[0]?.id;
          return (
            <div key={d.id} className="rounded-2xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
              <div className="flex justify-between font-semibold text-gray-900 dark:text-gray-100"><span>{t(`docs.type.${d.type}`)} #{d.number}</span><span dir="ltr">₪{d.total.toFixed(2)}</span></div>
              <div className="flex gap-2">
                <select className={`${inp} flex-1 min-w-0`} aria-label={t('docs.printOn')} title={t('docs.printOn')} value={pid ?? ''} onChange={(e) => setPrinter({ ...printer, [d.id]: Number(e.target.value) })}>
                  {!st?.printers.length && <option value="">{t('docs.noPrinters')}</option>}
                  {st?.printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button type="button" disabled={!pid || print.isPending} onClick={() => print.mutate({ id: d.id, pid })} title={t('docs.printHint')}
                  className="min-h-[48px] px-5 rounded-xl bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 font-semibold disabled:opacity-40">🖨 {t('docs.print')}</button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['sms', 'whatsapp'] as const).map((ch) => (
                  <button key={ch} type="button" disabled={send.isPending || !cust.phone.trim()} onClick={() => send.mutate({ id: d.id, ch })} title={t('docs.sendHint')}
                    className="min-h-[48px] rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold disabled:opacity-40">{ch === 'sms' ? '💬 SMS' : '🟢 WhatsApp'}</button>
                ))}
              </div>
              {d.sent > 0 && <p className="text-xs text-green-600">✓ {t('docs.sentCount', { n: d.sent })}</p>}
            </div>
          );
        })}

        <button type="button" onClick={onClose} className="w-full min-h-[52px] rounded-2xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold">{t('docs.done')}</button>
      </div>
    </div>
  );
}
