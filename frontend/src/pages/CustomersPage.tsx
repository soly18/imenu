import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Plus, Tags, Trash2, Search as SearchIcon, X as XIcon, Pencil, HandCoins, ArrowLeft } from 'lucide-react';
import { customersApi, settingsApi, documentsApi, deviceTerminal, type Customer, type CustomerGroup, type LedgerLine, type StatementSel, type PendingNote } from '@/api';
import { Printer, Send, FileStack } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { fmtDateTime, fmtMoney } from '@/utils/format';
import NumInput from '@/components/common/NumInput';

import TouchDateTime from '@/components/common/TouchDateTime';
const METHODS = ['cash', 'credit_card', 'cheque', 'voucher'] as const;
const field = 'w-full border rounded-xl px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 border-gray-300 dark:border-gray-600';
const btn = 'min-h-[44px] px-4 rounded-xl font-semibold';

/** The reason (code) the server gave, as a sentence in the user's language. */
function useErr() {
  const { t } = useTranslation();
  return (e: any) => {
    const code = e?.response?.data?.code;
    return code && t(`customers.errors.${code}`, { defaultValue: '' }) || t('common.error');
  };
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-3" onClick={onClose}>
      <div className={`bg-white dark:bg-gray-800 rounded-3xl w-full ${wide ? 'max-w-2xl' : 'max-w-md'} p-5 max-h-[92dvh] overflow-y-auto`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{title}</h2>
          <button onClick={onClose} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="close"><XIcon className="w-5 h-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function BalanceText({ v, lng }: { v: number; lng: string }) {
  const { t } = useTranslation();
  if (Math.abs(v) < 0.005) return <span className="text-gray-500">{t('customers.settled')}</span>;
  return <span className={`font-bold ${v > 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`} dir="ltr">{fmtMoney(v > 0 ? -v : Math.abs(v), lng)} <span className="text-xs font-medium">{v > 0 ? t('customers.owes') : t('customers.inCredit')}</span></span>;
}

/** A labelled field. Defined at the top level on purpose: inside the form it would be a new component on every keystroke and the input would lose focus. */
function L({ k, children }: { k: string; children: React.ReactNode }) {
  const { t } = useTranslation();
  return <label className="block text-sm"><span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t(`customers.${k}`)}</span>{children}</label>;
}

// ── create / edit ───────────────────────────────────────────────────────
function CustomerForm({ customer, onClose, onSaved }: { customer?: Customer; onClose: () => void; onSaved: (c: Customer) => void }) {
  const { t, i18n } = useTranslation();
  const err = useErr();
  const [f, setF] = useState({
    name: customer?.name || '', phone: customer?.phone || '', taxId: customer?.taxId || '', address: customer?.address || '', email: customer?.email || '', notes: customer?.notes || '',
    creditLimit: String(customer?.creditLimit ?? 0), docMode: customer?.docMode || 'delivery_note', lang: customer?.lang || i18n.language.slice(0, 2), isActive: customer?.isActive ?? true, groupId: String(customer?.groupId ?? ''),
  });
  const { data: groups = [] } = useQuery({ queryKey: ['customer-groups'], queryFn: customersApi.groups });
  const set = (k: string, v: any) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => { const body = { ...f, creditLimit: Number(f.creditLimit) || 0, groupId: f.groupId ? Number(f.groupId) : null } as any; return customer ? customersApi.update(customer.id, body) : customersApi.create(body); },
    onSuccess: (c) => { toast.success('✅'); onSaved(c); },
    onError: (e) => toast.error(err(e)),
  });
  const lock = !!customer && customer.openCount > 0;
  return (
    <Modal title={t(customer ? 'customers.edit' : 'customers.new')} onClose={onClose}>
      <div className="space-y-3">
        <L k="name"><input className={field} value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus /></L>
        <div className="grid grid-cols-2 gap-3">
          <L k="phone"><NumInput phone className={field} dir="ltr" label={t('customers.phone')} value={f.phone} onChange={(e) => set('phone', e.target.value)} /></L>
          <L k="taxId"><input className={field} dir="ltr" value={f.taxId} onChange={(e) => set('taxId', e.target.value)} /></L>
        </div>
        <L k="group">
          <select className={field} value={f.groupId} onChange={(e) => set('groupId', e.target.value)}>
            <option value="">{t('customers.noGroup')}</option>
            {groups.filter((g) => g.isActive || String(g.id) === f.groupId).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </L>
        <L k="address"><input className={field} value={f.address} onChange={(e) => set('address', e.target.value)} /></L>
        <L k="email"><input className={field} type="email" dir="ltr" value={f.email} onChange={(e) => set('email', e.target.value)} /></L>
        <L k="creditLimit"><NumInput inputMode="decimal" min="0" className={field} value={f.creditLimit} onChange={(e) => set('creditLimit', e.target.value)} /></L>
        <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2">{t('customers.creditLimitHelp')}</p>
        <div>
          <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('customers.docMode')}</span>
          <div className="grid grid-cols-2 gap-2">
            {(['delivery_note', 'invoice'] as const).map((m) => (
              <button key={m} type="button" disabled={lock && m !== f.docMode} aria-pressed={f.docMode === m} onClick={() => set('docMode', m)}
                className={`${btn} border disabled:opacity-40 ${f.docMode === m ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>
                {t(m === 'invoice' ? 'customers.modeInvoice' : 'customers.modeDeliveryNote')}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{lock ? t('customers.modeLocked') : t('customers.modeHelp')}</p>
        </div>
        <L k="language">
          <select className={field} value={f.lang} onChange={(e) => set('lang', e.target.value)}>
            {[['he', 'עברית'], ['en', 'English'], ['ar', 'العربية'], ['ru', 'Русский']].map(([v, n]) => <option key={v} value={v}>{n}</option>)}
          </select>
        </L>
        <L k="notes"><input className={field} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></L>
        {customer && (
          <label className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-100"><input type="checkbox" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} /> {t('customers.active')}</label>
        )}
        <button disabled={save.isPending || !f.name.trim()} onClick={() => save.mutate()} className={`${btn} w-full bg-brand-500 text-white disabled:opacity-50`}>{t('common.save')}</button>
      </div>
    </Modal>
  );
}

function GroupsModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const err = useErr(), qc = useQueryClient();
  const { data: groups = [] } = useQuery({ queryKey: ['customer-groups'], queryFn: customersApi.groups });
  const [edit, setEdit] = useState<{ id?: number; name: string; name2: string; isActive: boolean } | null>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ['customer-groups'] }); qc.invalidateQueries({ queryKey: ['customers'] }); };
  const save = useMutation({
    mutationFn: () => customersApi.saveGroup({ id: edit!.id, name: edit!.name, name2: edit!.name2, isActive: edit!.isActive }),
    onSuccess: () => { toast.success('✅'); setEdit(null); done(); }, onError: (e) => toast.error(err(e)),
  });
  const del = useMutation({ mutationFn: (id: number) => customersApi.deleteGroup(id), onSuccess: done, onError: (e) => toast.error(err(e)) });
  return (
    <Modal title={t('customers.groups')} onClose={onClose}>
      {edit ? (
        <div className="space-y-3">
          <L k="groupName"><input className={field} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus /></L>
          <L k="nameSecond"><input className={field} value={edit.name2} onChange={(e) => setEdit({ ...edit, name2: e.target.value })} /></L>
          <label className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-100"><input type="checkbox" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> {t('customers.active')}</label>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setEdit(null)} className={`${btn} border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100`}>{t('common.cancel')}</button>
            <button disabled={save.isPending || !edit.name.trim()} onClick={() => save.mutate()} className={`${btn} bg-brand-500 text-white disabled:opacity-50`}>{t('common.save')}</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="divide-y divide-gray-100 dark:divide-gray-700 border border-gray-100 dark:border-gray-700 rounded-xl overflow-hidden">
            {groups.length === 0 && <div className="p-4 text-center text-sm text-gray-500">{t('customers.noGroup')}</div>}
            {groups.map((g) => (
              <div key={g.id} className="flex items-center gap-2 px-3 py-2 min-h-[52px]">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-gray-900 dark:text-gray-100 truncate">{g.name}{!g.isActive && <span className="ms-2 text-xs font-normal text-gray-500">({t('customers.inactive')})</span>}</div>
                  <div className="text-xs text-gray-500">{g.customers} {t('customers.customersCount')}</div>
                </div>
                <button aria-label="edit" onClick={() => setEdit({ id: g.id, name: g.name, name2: g.name2 || '', isActive: g.isActive })} className="p-2 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"><Pencil className="w-4 h-4" /></button>
                <button aria-label="delete" onClick={() => { if (window.confirm(t('customers.deleteGroup'))) del.mutate(g.id); }} className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-gray-700"><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
          </div>
          <button onClick={() => setEdit({ name: '', name2: '', isActive: true })} className={`${btn} w-full bg-brand-500 text-white flex items-center justify-center gap-2`}><Plus className="w-5 h-5" />{t('customers.newGroup')}</button>
        </div>
      )}
    </Modal>
  );
}

// ── the customer pays ───────────────────────────────────────────────────
function SettleModal({ customer, open, onClose, onDone, initial }: { customer: Customer; open: LedgerLine[]; onClose: () => void; onDone: () => void; initial?: number[] }) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language, err = useErr();
  const [picked, setPicked] = useState<Set<number>>(new Set(initial ?? open.map((o) => o.id)));
  const { data: rnd } = useQuery({ queryKey: ['rounding'], queryFn: settingsApi.rounding });
  const step = rnd?.step && rnd.step > 0.011 ? rnd.step : 0;
  /** What the picked documents come to: delivery notes that are not on an invoice yet are rounded together (as the invoice will be), the rest as they stand. */
  const sumOf = (set: Set<number>) => {
    const ps = open.filter((o) => set.has(o.id));
    const fresh = customer.docMode === 'delivery_note' ? ps.filter((o) => o.docType === 'delivery_note' && !o.invoiceId) : [];
    const exact = fresh.reduce((n, o) => n + o.open, 0), rest = ps.filter((o) => !fresh.includes(o)).reduce((n, o) => n + o.open, 0);
    const rounded = step && exact > 0 ? Math.round(exact / step + 1e-9) * step : exact;
    return Math.round((rounded + rest) * 100) / 100;
  };
  const pickedTotal = useMemo(() => sumOf(picked), [open, picked, step]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [amount, setAmount] = useState(String(pickedTotal));
  const [method, setMethod] = useState<string>('cash');
  const [alloc, setAlloc] = useState('');
  const toggle = (id: number) => {
    const n = new Set(picked); n.has(id) ? n.delete(id) : n.add(id); setPicked(n);
    setAmount(String(sumOf(n)));
  };
  const all = () => { const n = picked.size === open.length ? new Set<number>() : new Set(open.map((o) => o.id)); setPicked(n); setAmount(String(sumOf(n))); };
  const pay = Number(amount) || 0;
  const left = Math.max(0, Math.round((pay - pickedTotal) * 100) / 100);
  const go = useMutation({
    mutationFn: () => customersApi.settle(customer.id, { chargeIds: [...picked], amount: pay, method, lang: customer.lang, terminalId: deviceTerminal.get(), allocationNumber: alloc || undefined }),
    onSuccess: (r) => {
      toast.success(`✅ ${t('customers.saved')}${r.documents.length ? ` · ${r.documents.map((d) => `${t(`customers.docs.${d.type}`)} ${d.number}${d.printed ? '' : ` (${t('customers.notPrinted')})`}`).join(', ')}` : ''}`, { duration: 6000 });
      onDone();
    },
    onError: (e) => toast.error(err(e)),
  });
  const invoiceOnly = useMutation({
    mutationFn: () => customersApi.settle(customer.id, { chargeIds: [...picked], amount: 0, method: 'cash', lang: customer.lang, terminalId: deviceTerminal.get(), allocationNumber: alloc || undefined }),
    onSuccess: (r) => { toast.success(`✅ ${r.documents.map((d) => `${t(`customers.docs.${d.type}`)} ${d.number}${d.printed ? '' : ` (${t('customers.notPrinted')})`}`).join(', ')}`, { duration: 6000 }); onDone(); },
    onError: (e) => toast.error(err(e)),
  });
  const canInvoiceOnly = customer.docMode === 'delivery_note' && open.some((o) => picked.has(o.id) && o.docType === 'delivery_note' && !o.invoiceId);
  const desc = (o: LedgerLine) => o.docType ? `${t(`customers.docs.${o.docType}`)} ${o.docNo ?? ''}`.trim() : (o.note || t('customers.opening'));
  return (
    <Modal title={`${t('customers.receivePayment')} · ${customer.name}`} onClose={onClose} wide>
      <div className="flex items-center justify-between mb-2 text-sm">
        <span className="font-semibold text-gray-700 dark:text-gray-200">{t('customers.openDocs')}</span>
        {open.length > 0 && <button onClick={all} className="text-brand-600 dark:text-brand-400 font-medium">{t('customers.selectAll')}</button>}
      </div>
      <div className="border border-gray-200 dark:border-gray-700 rounded-xl divide-y divide-gray-100 dark:divide-gray-700 max-h-64 overflow-y-auto mb-3">
        {open.length === 0 && <div className="p-4 text-center text-sm text-gray-500">{t('customers.noMovements')}</div>}
        {open.map((o) => (
          <label key={o.id} className="flex items-center gap-3 p-3 min-h-[48px] cursor-pointer">
            <input type="checkbox" className="w-5 h-5" checked={picked.has(o.id)} onChange={() => toggle(o.id)} />
            <div className="flex-1 min-w-0">
              <div className="font-medium text-gray-900 dark:text-gray-100 truncate">{desc(o)}{o.invoiceNo ? ` · ${t('customers.inInvoice', { n: o.invoiceNo })}` : ''}</div>
              <div className="text-xs text-gray-500">{fmtDateTime(o.createdAt, lng)}{o.paidAmount > 0 ? ` · ${t('customers.paidPart', { p: fmtMoney(o.paidAmount, lng) })}` : ''}</div>
            </div>
            <div className="font-bold text-gray-900 dark:text-gray-100" dir="ltr">{fmtMoney(o.open, lng)}</div>
          </label>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 mb-3">
        <label className="block text-sm"><span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('customers.payAmount')}</span>
          <NumInput inputMode="decimal" min="0" className={`${field} text-lg font-bold`} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <div className="text-sm"><span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('customers.selected')}</span>
          <div className="px-3 py-2 rounded-xl bg-gray-50 dark:bg-gray-900 text-lg font-bold" dir="ltr">{fmtMoney(pickedTotal, lng)}</div></div>
      </div>
      {left > 0 && <p className="text-sm text-amber-700 dark:text-amber-400 mb-2">{t('customers.leftover')}: <b dir="ltr">{fmtMoney(left, lng)}</b></p>}
      <div className="mb-4">
        <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('customers.method')}</span>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {METHODS.map((m) => (
            <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)}
              className={`${btn} border text-sm ${method === m ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`payments.${m}`)}</button>
          ))}
        </div>
      </div>
      {canInvoiceOnly && (
        <label className="block text-sm mb-2"><span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('customers.allocation')}</span>
          <NumInput code className={field} value={alloc} onChange={(e) => setAlloc(e.target.value)} /></label>
      )}
      {canInvoiceOnly && (
        <button disabled={invoiceOnly.isPending} onClick={() => invoiceOnly.mutate()} className={`${btn} w-full mb-2 border border-brand-500 text-brand-600 dark:text-brand-400 disabled:opacity-50`}>{t('customers.invoiceOnly')}</button>
      )}
      <button disabled={go.isPending || (!picked.size && !(pay > 0))} onClick={() => go.mutate()} className={`${btn} w-full bg-green-600 text-white disabled:opacity-50`}>{t('customers.confirm')} · {fmtMoney(pay, lng)}</button>
    </Modal>
  );
}

function AdjustModal({ customer, onClose, onDone }: { customer: Customer; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const err = useErr();
  const [amount, setAmount] = useState(''), [note, setNote] = useState(''), [credit, setCredit] = useState(false);
  const go = useMutation({ mutationFn: () => customersApi.adjust(customer.id, (credit ? -1 : 1) * Math.abs(Number(amount)), note), onSuccess: () => { toast.success('✅'); onDone(); }, onError: (e) => toast.error(err(e)) });
  return (
    <Modal title={`${t('customers.adjust')} · ${customer.name}`} onClose={onClose}>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{t('customers.adjustHelp')}</p>
      <div className="grid grid-cols-2 gap-2 mb-3">
        {[false, true].map((c) => (
          <button key={String(c)} type="button" aria-pressed={credit === c} onClick={() => setCredit(c)}
            className={`${btn} border ${credit === c ? 'bg-brand-500 border-brand-500 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(c ? 'customers.credit' : 'customers.debit')}</button>
        ))}
      </div>
      <label className="block text-sm mb-3"><span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('customers.amount')}</span>
        <NumInput inputMode="decimal" min="0" className={field} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="block text-sm mb-4"><span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('customers.adjustNote')}</span>
        <input className={field} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button disabled={go.isPending || !Number(amount)} onClick={() => go.mutate()} className={`${btn} w-full bg-brand-500 text-white disabled:opacity-50`}>{t('common.save')}</button>
    </Modal>
  );
}

/** One document of the account (a delivery note, an invoice…): sent by SMS / WhatsApp / e-mail, exactly the document that prints. */
function SendDocModal({ customer, line, onClose }: { customer: Customer; line: { documentId: number | null; docType: string | null; docNo: number | null }; onClose: () => void }) {
  const { t } = useTranslation(); const qc = useQueryClient();
  const [ch, setCh] = useState<'sms' | 'whatsapp' | 'email'>(customer.email && !customer.phone ? 'email' : 'sms');
  const [to, setTo] = useState(ch === 'email' ? (customer.email || '') : (customer.phone || ''));
  const pick = (c: 'sms' | 'whatsapp' | 'email') => { setCh(c); setTo(c === 'email' ? (customer.email || '') : (customer.phone || '')); };
  const go = useMutation({
    mutationFn: () => documentsApi.send(line.documentId!, ch, to.trim()),
    onSuccess: (r) => { if (r.success) { toast.success(t('customers.sentOk')); qc.invalidateQueries({ queryKey: ['customer', customer.id] }); qc.invalidateQueries({ queryKey: ['customers'] }); onClose(); } else toast.error(`${t('customers.sendFailed')}: ${r.response}`, { duration: 7000 }); },
    onError: (e: any) => toast.error(`${t('customers.sendFailed')}${e?.response?.data?.response ? `: ${e.response.data.response}` : ''}`, { duration: 7000 }),
  });
  return (
    <Modal title={`${t('customers.sendDoc')} · ${t(`customers.docs.${line.docType}`)} ${line.docNo}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="flex gap-2">
          {(['sms', 'whatsapp', 'email'] as const).map((c) => (
            <button key={c} onClick={() => pick(c)} className={`${btn} flex-1 border ${ch === c ? 'bg-brand-500 text-white border-brand-500' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`customers.${c}`)}</button>
          ))}
        </div>
        <label className="block text-sm text-gray-500">{t('customers.sendTo')}
          <input className={`${field} mt-1`} dir="ltr" inputMode={ch === 'email' ? 'email' : 'tel'} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button disabled={go.isPending || !to.trim()} onClick={() => go.mutate()} className={`${btn} w-full bg-sky-600 text-white disabled:opacity-50`}>{t('customers.sendDoc')}</button>
      </div>
    </Modal>
  );
}

function SendStatementModal({ customer, selection, onClose }: { customer: Customer; selection: StatementSel; onClose: () => void }) {
  const { t } = useTranslation();
  const [ch, setCh] = useState<'sms' | 'whatsapp' | 'email'>('sms');
  const [to, setTo] = useState(customer.phone || '');
  const pick = (c: 'sms' | 'whatsapp' | 'email') => { setCh(c); setTo(c === 'email' ? (customer.email || '') : (customer.phone || '')); };
  const go = useMutation({
    mutationFn: () => customersApi.sendStatement(customer.id, ch, to.trim(), selection, customer.lang),
    onSuccess: (r) => { if (r.success) { toast.success(t('customers.sentOk')); onClose(); } else toast.error(`${t('customers.sendFailed')}: ${r.response}`, { duration: 7000 }); },
    onError: (e: any) => toast.error(`${t('customers.sendFailed')}${e?.response?.data?.response ? `: ${e.response.data.response}` : ''}`, { duration: 7000 }),
  });
  return (
    <Modal title={t('customers.sendStatement')} onClose={onClose}>
      <div className="space-y-3">
        <div className="text-sm text-gray-500">{t('customers.sendVia')}</div>
        <div className="flex gap-2">
          {(['sms', 'whatsapp', 'email'] as const).map((c) => (
            <button key={c} onClick={() => pick(c)} className={`${btn} flex-1 border ${ch === c ? 'bg-brand-500 text-white border-brand-500' : 'border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(`customers.${c}`)}</button>
          ))}
        </div>
        <label className="block text-sm text-gray-500">{t('customers.sendTo')}
          <input className={`${field} mt-1`} dir="ltr" inputMode={ch === 'email' ? 'email' : 'tel'} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <p className="text-xs text-gray-500">{t('customers.statementNote')}</p>
        <button disabled={go.isPending || !to.trim()} onClick={() => go.mutate()} className={`${btn} w-full bg-sky-600 text-white disabled:opacity-50`}>{t('customers.sendStatement')}</button>
      </div>
    </Modal>
  );
}

// ── one customer: balance + the account statement, like a bank ──────────
function CustomerDetail({ id, onBack }: { id: number; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language, qc = useQueryClient();
  const isManager = ['admin', 'manager'].includes(useAuthStore((s) => s.employee?.role) || '');
  const { data } = useQuery({ queryKey: ['customer', id], queryFn: () => customersApi.get(id) });
  const [dlg, setDlg] = useState<'edit' | 'settle' | 'adjust' | 'send' | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [last, setLast] = useState<number | null>(null);
  const [dFrom, setDFrom] = useState(''); const [dTo, setDTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [byDay, setByDay] = useState(false);
  const [docLine, setDocLine] = useState<{ documentId: number | null; docType: string | null; docNo: number | null } | null>(null);
  const errMsg = useErr();
  const refresh = () => { qc.invalidateQueries({ queryKey: ['customer', id] }); qc.invalidateQueries({ queryKey: ['customers'] }); setDlg(null); };
  if (!data) return <div className="p-6 text-gray-500">…</div>;
  const c = data.customer;
  const rows = data.ledger;   // newest first
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');
  const pickRow = (l: LedgerLine, shift: boolean) => {
    const n = new Set(sel);
    if (shift && last != null) {
      const a = rows.findIndex((r) => r.id === last), b = rows.findIndex((r) => r.id === l.id);
      if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) n.add(rows[i].id);
    } else n.has(l.id) ? n.delete(l.id) : n.add(l.id);
    setSel(n); setLast(l.id);
  };
  const fillBetween = () => {
    const idx = rows.map((r, i) => (sel.has(r.id) ? i : -1)).filter((i) => i >= 0);
    if (idx.length < 2) return;
    setSel(new Set(rows.slice(idx[0], idx[idx.length - 1] + 1).map((r) => r.id)));
  };
  const byDates = () => setSel(new Set(rows.filter((r) => (!dFrom || dayOf(r.createdAt) >= dFrom) && (!dTo || dayOf(r.createdAt) <= dTo)).map((r) => r.id)));
  const selection: StatementSel = { ids: [...sel], groupByDay: byDay };
  const printDoc = async (l: { documentId: number | null }) => {
    setBusy(true);
    try { await documentsApi.print(l.documentId!, undefined, deviceTerminal.get()); toast.success(t('customers.printedOk')); qc.invalidateQueries({ queryKey: ['customer', id] }); }
    catch (e: any) { toast.error(e?.response?.data?.code === 'NO_PRINTER' ? t('customers.noPrinter') : errMsg(e)); }
    finally { setBusy(false); }
  };
  const lowSel = Math.min(...sel), highSel = Math.max(...sel);
  const noteIds = c.docMode === 'delivery_note' ? data.open.filter((o) => o.docType === 'delivery_note' && !o.invoiceId && sel.size > 0 && o.id >= lowSel && o.id <= highSel).map((o) => o.id) : [];
  const printSt = async () => {
    setBusy(true);
    try { await customersApi.printStatement(id, selection, deviceTerminal.get(), c.lang); toast.success(t('customers.printedOk')); }
    catch (e: any) { toast.error(e?.response?.data?.code === 'NO_PRINTER' ? t('customers.noPrinter') : (e?.response?.data?.error || errMsg(e))); }
    finally { setBusy(false); }
  };
  const describe = (l: LedgerLine) => {
    if (l.kind === 'charge' && l.docType === 'delivery_note' && l.docNo) return `${t('customers.docs.delivery_note')} ${l.docNo}${l.orderNo ? ` · ${t('customers.sale', { n: l.orderNo })}` : ''}`;
    if (l.kind === 'charge') return l.orderNo ? t('customers.sale', { n: l.orderNo }) : (l.note && !l.note.startsWith('rounding:') ? l.note : t('customers.opening'));
    if (l.kind === 'payment') return `${t('customers.payment')}${l.method ? ` · ${t(`payments.${l.method}`)}` : ''}`;
    return l.note || t('customers.adjustment');
  };
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="flex items-center gap-1 text-sm text-brand-600 dark:text-brand-400 min-h-[40px]"><ArrowLeft className="w-4 h-4 rtl:rotate-180" />{t('customers.title')}</button>
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 truncate">{c.name}{!c.isActive && <span className="ms-2 text-xs font-medium text-gray-500">({t('customers.inactive')})</span>}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400" dir="auto">{[c.phone, c.taxId && `${t('customers.taxId')} ${c.taxId}`, c.address].filter(Boolean).join(' · ')}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t(c.docMode === 'invoice' ? 'customers.modeInvoice' : 'customers.modeDeliveryNote')}{c.creditLimit > 0 ? ` · ${t('customers.limitShort')} ${fmtMoney(c.creditLimit, lng)}` : ''}</p>
          </div>
          <div className="text-end">
            <div className="text-xs text-gray-500">{t('customers.balance')}</div>
            <div className="text-2xl"><BalanceText v={c.balance} lng={lng} /></div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          <button onClick={() => setDlg('settle')} className={`${btn} bg-green-600 text-white flex items-center gap-2`}><HandCoins className="w-5 h-5" />{t('customers.receivePayment')}</button>
          {isManager && <button onClick={() => setDlg('edit')} className={`${btn} border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 flex items-center gap-2`}><Pencil className="w-4 h-4" />{t('customers.edit')}</button>}
          {isManager && <button onClick={() => setDlg('adjust')} className={`${btn} border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100`}>{t('customers.adjust')}</button>}
        </div>
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden">
        <div className="px-4 py-3 font-semibold text-gray-900 dark:text-gray-100 border-b border-gray-100 dark:border-gray-700">{t('customers.statement')}</div>
        {rows.length > 0 && (
          <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-700 space-y-2 bg-gray-50 dark:bg-gray-900/40">
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-gray-500">{t('customers.dateFrom')}<TouchDateTime withTime={false} className={`${field} !w-auto block`} value={dFrom} onChange={(v) => setDFrom(v)} /></label>
              <label className="text-xs text-gray-500">{t('customers.dateTo')}<TouchDateTime withTime={false} className={`${field} !w-auto block`} value={dTo} onChange={(v) => setDTo(v)} /></label>
              <button onClick={byDates} disabled={!dFrom && !dTo} className={`${btn} border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 disabled:opacity-40`}>{t('customers.pickByDates')}</button>
              <button onClick={() => setSel(new Set(rows.map((r) => r.id)))} className={`${btn} border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100`}>{t('customers.selAll')}</button>
              {([['thisMonth', 0], ['lastMonth', 1], ['last3', 3]] as const).map(([k, n]) => (
                <button key={k} onClick={() => { const now = new Date(), a = k === 'last3' ? new Date(now.getFullYear(), now.getMonth() - 2, 1) : new Date(now.getFullYear(), now.getMonth() - n, 1), z = k === 'lastMonth' ? new Date(now.getFullYear(), now.getMonth(), 0) : now, f = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; setDFrom(f(a)); setDTo(f(z)); setSel(new Set(rows.filter((r) => dayOf(r.createdAt) >= f(a) && dayOf(r.createdAt) <= f(z)).map((r) => r.id))); }} className={`${btn} border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100`}>{t(`customers.${k}`)}</button>
              ))}
            </div>
            {sel.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t('customers.selectedN', { n: sel.size })}</span>
                {sel.size >= 2 && <button onClick={fillBetween} className={`${btn} border border-brand-500 text-brand-700 dark:text-brand-300`}>{t('customers.fillBetween')}</button>}
                <button onClick={() => setSel(new Set())} className={`${btn} text-gray-600 dark:text-gray-300`}>{t('customers.clearSel')}</button>
              </div>
            )}
            <label className="flex items-center gap-3 min-h-[44px] text-sm font-medium text-gray-900 dark:text-gray-100"><input type="checkbox" className="w-6 h-6 accent-brand-500" checked={byDay} onChange={(e) => setByDay(e.target.checked)} />{t('customers.groupByDay')}</label>
            <div className="flex flex-wrap items-center gap-2">
              <button disabled={busy} onClick={printSt} className={`${btn} bg-brand-500 text-white flex items-center gap-2 disabled:opacity-50`}><Printer className="w-5 h-5" />{t('customers.printStatement')}</button>
              <button onClick={() => setDlg('send')} className={`${btn} bg-sky-600 text-white flex items-center gap-2`}><Send className="w-5 h-5" />{t('customers.sendStatement')}</button>
              {sel.size > 0 && c.docMode === 'delivery_note' && <button disabled={noteIds.length === 0} title={noteIds.length === 0 ? t('customers.noNotes') : t('customers.consolidatedHelp')} onClick={() => setDlg('settle')} className={`${btn} bg-green-600 text-white flex items-center gap-2 disabled:opacity-40`}><FileStack className="w-5 h-5" />{t('customers.consolidated')}</button>}
              <span className="text-sm text-gray-600 dark:text-gray-300">{sel.size > 0 ? t('customers.selectedN', { n: sel.size }) : t('customers.wholeStatement')}</span>
            </div>
            <p className="text-xs text-gray-500">{t('customers.statementNote')}</p>
          </div>
        )}
        {data.pending?.length > 0 && (
          <div className="px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border-b border-amber-200 dark:border-amber-800 space-y-2">
            <div className="text-sm font-semibold text-amber-800 dark:text-amber-300">{t('customers.pendingTitle')}</div>
            <p className="text-xs text-amber-800/80 dark:text-amber-300/80">{t('customers.pendingHelp')}</p>
            {data.pending.map((p: PendingNote) => (
              <div key={p.documentId} className="flex flex-wrap items-center justify-between gap-2 text-gray-900 dark:text-gray-100">
                <div><span className="font-medium">{t(`customers.docs.${p.docType}`)} {p.docNo}</span>{p.orderNo ? ` · ${t('customers.sale', { n: p.orderNo })}` : ''} · <bdi>{fmtDateTime(p.createdAt, lng)}</bdi> · <bdi>{fmtMoney(p.total, lng)}</bdi></div>
                <div className="flex gap-2">
                  <button disabled={busy} onClick={() => printDoc(p)} className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-sm flex items-center gap-1 disabled:opacity-50"><Printer className="w-4 h-4" />{t('customers.printDoc')}</button>
                  <button onClick={() => setDocLine(p)} className="min-h-[40px] px-3 rounded-lg border border-sky-500 text-sky-700 dark:text-sky-300 text-sm flex items-center gap-1"><Send className="w-4 h-4" />{t('customers.sendDoc')}</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {data.ledger.length === 0 && <div className="p-6 text-center text-gray-500">{t('customers.noMovements')}</div>}
        {data.ledger.length > 0 && (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {data.ledger.map((l) => (
              <div key={l.id} className={`flex items-start gap-3 px-4 py-3 text-gray-900 dark:text-gray-100 ${sel.has(l.id) ? 'bg-brand-50 dark:bg-brand-900/20' : ''}`}>
                <input type="checkbox" aria-label={t('customers.selectRows')} className="w-6 h-6 mt-1 shrink-0 accent-brand-500" checked={sel.has(l.id)} onChange={() => undefined} onClick={(e) => pickRow(l, e.shiftKey)} />
                <div className="flex-1 min-w-0">
                  <div className="font-medium break-words">{describe(l)}</div>
                  <div className="text-xs text-gray-500 break-words">
                    <bdi>{fmtDateTime(l.createdAt, lng)}</bdi>
                    {l.docType && l.docNo && !(l.kind === 'charge' && l.docType === 'delivery_note') ? ` · ${t(`customers.docs.${l.docType}`)} ${l.docNo}` : ''}
                    {l.invoiceNo ? ` · ${t('customers.inInvoice', { n: l.invoiceNo })}` : ''}
                  </div>
                  {l.note?.startsWith('rounding:') && <div className="text-xs text-gray-500">{t('customers.roundingNote')} {l.note.slice(9)}</div>}
                  {l.kind === 'charge' && l.open > 0.004 && <div className="text-xs font-medium text-amber-700 dark:text-amber-400">{t('customers.open')} {fmtMoney(l.open, lng)}</div>}
                  {l.documentId && l.docType && (
                    <div className="flex gap-2 mt-1">
                      <button disabled={busy} onClick={() => printDoc(l)} className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-sm flex items-center gap-1 disabled:opacity-50"><Printer className="w-4 h-4" />{t('customers.printDoc')}</button>
                      <button onClick={() => setDocLine(l)} className="min-h-[40px] px-3 rounded-lg border border-sky-500 text-sky-700 dark:text-sky-300 text-sm flex items-center gap-1"><Send className="w-4 h-4" />{t('customers.sendDoc')}</button>
                    </div>
                  )}
                </div>
                <div className="text-end shrink-0" dir="ltr">
                  <div className={`font-bold ${l.amount > 0 ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>{l.amount > 0 ? '−' : '+'}{fmtMoney(Math.abs(l.amount), lng)}</div>
                  <div className="text-xs text-gray-500">{t('customers.balanceCol')} {fmtMoney(Math.abs(l.balanceAfter) < 0.005 ? 0 : -l.balanceAfter, lng)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {dlg === 'edit' && <CustomerForm customer={c} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg === 'settle' && <SettleModal customer={c} open={data.open} initial={noteIds.length ? noteIds : undefined} onClose={() => setDlg(null)} onDone={() => { setSel(new Set()); refresh(); }} />}
      {docLine && <SendDocModal customer={c} line={docLine} onClose={() => setDocLine(null)} />}
      {dlg === 'send' && <SendStatementModal customer={c} selection={selection} onClose={() => setDlg(null)} />}
      {dlg === 'adjust' && <AdjustModal customer={c} onClose={() => setDlg(null)} onDone={refresh} />}
    </div>
  );
}

// ── the list ───────────────────────────────────────────────────────────
export default function CustomersPage() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language, qc = useQueryClient();
  const isManager = ['admin', 'manager'].includes(useAuthStore((s) => s.employee?.role) || '');
  const [q, setQ] = useState(''), [sel, setSel] = useState<number | null>(null), [creating, setCreating] = useState(false), [showInactive, setShowInactive] = useState(false), [groupsOpen, setGroupsOpen] = useState(false), [grp, setGrp] = useState('');
  const { data: groups = [] } = useQuery({ queryKey: ['customer-groups'], queryFn: customersApi.groups });
  const { data: list = [] } = useQuery({ queryKey: ['customers', q], queryFn: () => customersApi.list(q) });
  const rows = list.filter((c) => (showInactive || c.isActive) && (!grp || (grp === 'none' ? !c.groupId : String(c.groupId) === grp)));
  const owed = Math.round(list.filter((c) => c.balance > 0).reduce((n, c) => n + c.balance, 0) * 100) / 100;
  const owing = list.filter((c) => c.balance > 0.004).length;

  if (sel !== null) return <div className="p-3 md:p-6 max-w-4xl mx-auto"><CustomerDetail id={sel} onBack={() => { setSel(null); qc.invalidateQueries({ queryKey: ['customers'] }); }} /></div>;
  return (
    <div className="p-3 md:p-6 max-w-4xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{t('customers.title')}</h1>
        {isManager && (
          <div className="flex gap-2">
            <button onClick={() => setGroupsOpen(true)} className={`${btn} border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 flex items-center gap-2`}><Tags className="w-5 h-5" />{t('customers.groups')}</button>
            <button onClick={() => setCreating(true)} className={`${btn} bg-brand-500 text-white flex items-center gap-2`}><Plus className="w-5 h-5" />{t('customers.new')}</button>
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-4">
          <div className="text-xs text-gray-500">{t('customers.totalOwed')}</div>
          <div className="text-2xl font-bold text-red-600 dark:text-red-400" dir="ltr">{fmtMoney(owed, lng)}</div>
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-4">
          <div className="text-xs text-gray-500">{t('customers.customersOwing')}</div>
          <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{owing}</div>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <SearchIcon className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('customers.search')} className={`${field} ps-9`} />
        </div>
        {groups.length > 0 && (
          <select value={grp} onChange={(e) => setGrp(e.target.value)} className={`${field} !w-auto`} aria-label={t('customers.group')}>
            <option value="">{t('customers.allGroups')}</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            <option value="none">{t('customers.noGroup')}</option>
          </select>
        )}
        <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />{t('customers.inactive')}</label>
      </div>
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm divide-y divide-gray-100 dark:divide-gray-700 overflow-hidden">
        {rows.length === 0 && <div className="p-8 text-center text-gray-500">{t('customers.noCustomers')}</div>}
        {rows.map((c) => (
          <button key={c.id} onClick={() => setSel(c.id)} className="w-full text-start flex items-center gap-3 px-4 py-3 min-h-[60px] hover:bg-gray-50 dark:hover:bg-gray-700/40">
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-gray-900 dark:text-gray-100 truncate">{c.name}{!c.isActive && <span className="ms-2 text-xs font-normal text-gray-500">({t('customers.inactive')})</span>}</div>
              <div className="text-xs text-gray-500 truncate" dir="auto">{[c.groupName, c.phone, t(c.docMode === 'invoice' ? 'customers.modeInvoice' : 'customers.modeDeliveryNote'), c.creditLimit > 0 && `${t('customers.limitShort')} ${fmtMoney(c.creditLimit, lng)}`].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="text-end"><BalanceText v={c.balance} lng={lng} /></div>
          </button>
        ))}
      </div>
      {groupsOpen && <GroupsModal onClose={() => setGroupsOpen(false)} />}
      {creating && <CustomerForm onClose={() => setCreating(false)} onSaved={(c) => { setCreating(false); qc.invalidateQueries({ queryKey: ['customers'] }); setSel(c.id); }} />}
    </div>
  );
}
