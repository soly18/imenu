import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import DocumentsModal from '@/components/pos/DocumentsModal';

/**
 * A printer icon for a closed (paid) order: opens the same window as right after paying: print / print again, SMS and WhatsApp of the
 * order's documents. It never issues a new document (a second print is marked as a copy by the server). Rendered as a span (role button)
 * so it can sit inside a card that is itself a button.
 */
export default function PrintDocButton({ orderId, orderNo, className = '' }: { orderId: number; orderNo?: string; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const go = (e: { stopPropagation: () => void; preventDefault: () => void }) => { e.stopPropagation(); e.preventDefault(); setOpen(true); };
  return (
    <>
      <span role="button" tabIndex={0} aria-label={t('docs.printInvoice')} title={t('docs.printInvoice')}
        onClick={go} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') go(e); }}
        className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 active:bg-gray-100 dark:active:bg-gray-700 touch-manipulation ${className}`}>
        <Printer className="w-5 h-5" strokeWidth={2} />
      </span>
      {open && createPortal(<div onClick={(e) => e.stopPropagation()}><DocumentsModal orderId={orderId} orderNo={orderNo} auto={[]} reopen onClose={() => setOpen(false)} /></div>, document.body)}
    </>
  );
}
