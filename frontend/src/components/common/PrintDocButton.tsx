import { useState, type MouseEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Printer, Loader2 } from 'lucide-react';
import { documentsApi, deviceTerminal } from '@/api';

/**
 * A printer icon for a closed (paid) order: prints only its invoice-receipt (else the receipt / invoice) on this device's printer.
 * It never issues a new document: a second print is marked as a copy by the server. Rendered as a span (role button) so it can sit inside a card that is itself a button.
 */
export default function PrintDocButton({ orderId, className = '' }: { orderId: number; className?: string }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const run = async (e: MouseEvent | KeyboardEvent) => {
    e.stopPropagation(); e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const docs = await documentsApi.list(orderId);
      const doc = ['invoice_receipt', 'receipt', 'invoice'].map((ty) => docs.find((d) => d.type === ty)).find(Boolean);
      if (!doc) { toast.error(t('docs.noneIssued')); return; }
      await documentsApi.print(doc.id, undefined, deviceTerminal.get());
      toast.success(`${t(`docs.type.${doc.type}`)} #${doc.number}: ${t('docs.printed')}`);
    } catch (err: any) {
      const code = err?.response?.data?.code;
      toast.error(code === 'NO_PRINTER' ? t('docs.noPrinterHere') : (err?.response?.data?.message || t('docs.printFailed')));
    } finally { setBusy(false); }
  };
  return (
    <span role="button" tabIndex={0} aria-label={t('docs.printInvoice')} title={t('docs.printInvoice')} aria-busy={busy}
      onClick={run} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') run(e); }}
      className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 active:bg-gray-100 dark:active:bg-gray-700 touch-manipulation ${busy ? 'opacity-50' : ''} ${className}`}>
      {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Printer className="w-5 h-5" strokeWidth={2} />}
    </span>
  );
}
