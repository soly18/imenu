import { useEffect, useRef, useState } from 'react';
import NumInput from '@/components/common/NumInput';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { documentsApi, deliveryApi, deviceTerminal, type AutoDoc } from '@/api';

const autoSentDocs = new Set<number>();   // survives a re-mount of the modal: one automatic SMS per document
const inp = 'w-full min-h-[52px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3 text-lg';

/** Shown after a payment: the invoice-receipt has already been issued and printed on this device's printer; here the customer may also get it by SMS / WhatsApp (phone needed). */
export default function DocumentsModal({ orderId, orderNo, auto, reopen, onClose }: { orderId: number; orderNo?: string; auto: AutoDoc[]; reopen?: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: docs = [] } = useQuery({ queryKey: ['order-docs', orderId], queryFn: () => documentsApi.list(orderId) });
  const { data: dlv } = useQuery({ queryKey: ['order-delivery', orderId], queryFn: () => deliveryApi.order(orderId), staleTime: 60000 });
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState<string[]>([]);
  const [reprinted, setReprinted] = useState<number[]>([]);
  useEffect(() => { if (!phone && dlv?.phone) setPhone(dlv.phone); }, [dlv]);   // a delivery / take-away order: the number taken for the order is already here, nothing to type
  const info = (id: number) => auto.find((a) => a.id === id);
  useEffect(() => { if (!phone) { const d = docs.find((x) => x.customerPhone); if (d?.customerPhone) setPhone(d.customerPhone); } }, [docs]);   // the customer's phone typed when the document was issued

  const print = useMutation({
    mutationFn: (id: number) => documentsApi.print(id, undefined, deviceTerminal.get()),
    onSuccess: (_r, id) => { setReprinted((p) => [...p, id]); toast.success(t('docs.printed')); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'NO_PRINTER' ? t('docs.noPrinterHere') : (e?.response?.data?.message || t('common.error'))),
  });
  const send = useMutation({
    mutationFn: ({ id, ch }: { id: number; ch: 'sms' | 'whatsapp' }) => documentsApi.send(id, ch, phone),
    onSuccess: (_r, v) => { setSentTo((p) => [...p, v.ch]); qc.invalidateQueries({ queryKey: ['order-docs', orderId] }); toast.success(t('docs.sent')); if (autoSent.current) onClose(); },
    onError: (e: any) => toast.error(e?.response?.data?.code === 'BAD_PHONE' ? t('docs.badPhone') : `${t('docs.sendFailed')}${e?.response?.data?.response ? ': ' + String(e.response.data.response).slice(0, 120) : ''}`),
  });
  const main = docs.find((d) => d.type === 'invoice_receipt') ?? docs[0];
  // straight after a payment, when the customer's phone is already known (a customer on the order): send the SMS by itself and close — no questions
  const autoSent = useRef(false);
  useEffect(() => {
    if (reopen || autoSent.current || !main) return;
    const ph = String(docs.find((x) => x.customerPhone)?.customerPhone || '').replace(/\D/g, '');
    if (ph.length < 9) return;
    if (autoSentDocs.has(main.id)) { autoSent.current = true; return; }
    autoSentDocs.add(main.id); autoSent.current = true; send.mutate({ id: main.id, ch: 'sms' });
  }, [docs]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end md:items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-800 w-full max-w-md rounded-2xl p-5 space-y-4 max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">{reopen ? t('docs.reopenTitle') : `✅ ${t('docs.paidTitle')}`}</h2>
          {orderNo && <p className="text-sm text-gray-500">{t('docs.order', { n: orderNo })}</p>}
        </div>

        {docs.map((d) => {
          const a = info(d.id), ok = a?.printed || reprinted.includes(d.id);
          return (
            <div key={d.id} className="rounded-2xl border border-gray-200 dark:border-gray-700 p-3 space-y-1">
              <div className="flex justify-between font-semibold text-gray-900 dark:text-gray-100"><span>{t(`docs.type.${d.type}`)} #{d.number}</span><span dir="ltr">₪{d.total.toFixed(2)}</span></div>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-sm ${ok ? 'text-green-600' : 'text-red-600'}`}>
                  {ok ? `🖨 ✓ ${a?.printerName ? t('docs.printedOn', { name: a.printerName }) : t('docs.printed')}` : reopen && !a ? '' : a?.error === 'NO_PRINTER' || (!a && !ok) ? t('docs.noPrinterHere') : `⚠ ${t('docs.printFailed')}`}
                </span>
                <button type="button" disabled={print.isPending} onClick={() => print.mutate(d.id)} title={t('docs.printHint')}
                  className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold disabled:opacity-40">🖨 {ok ? t('docs.reprint') : t('docs.print')}</button>
              </div>
            </div>
          );
        })}
        {!docs.length && <p className="text-sm text-gray-500">{t('docs.noneIssued')}</p>}

        {main && (
          <div className="space-y-2">
            <NumInput phone className={inp} dir="ltr" label={t('docs.phoneToSend')} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t('docs.phoneToSend')} />
            <div className="grid grid-cols-2 gap-2">
              {(['sms', 'whatsapp'] as const).map((ch) => (
                <button key={ch} type="button" disabled={send.isPending || !phone.trim()} onClick={() => send.mutate({ id: main.id, ch })} title={phone.trim() ? t('docs.sendHint') : t('docs.phoneNeeded')}
                  className="min-h-[56px] rounded-2xl border-2 border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-semibold disabled:opacity-40">{sentTo.includes(ch) ? '✓ ' : ''}{ch === 'sms' ? '💬 SMS' : '🟢 WhatsApp'}</button>
              ))}
            </div>
            {!phone.trim() && <p className="text-xs text-gray-400">{t('docs.phoneNeeded')}</p>}
          </div>
        )}

        <button type="button" onClick={onClose} className="w-full min-h-[56px] rounded-2xl bg-brand-500 text-white text-lg font-semibold">{t('docs.done')}</button>
      </div>
    </div>
  );
}
