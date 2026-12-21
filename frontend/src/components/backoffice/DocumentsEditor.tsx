import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { documentsApi, type DocSettings, type MessagingSettings, type PrintType } from '@/api';
import NumInput from '@/components/common/NumInput';

const card = 'bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-5 space-y-3 max-w-3xl';
const inp = 'w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-3';
const lab = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';
const primary = 'min-h-[44px] px-5 rounded-xl bg-brand-600 text-white font-semibold disabled:opacity-50';

function Check({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) {
  return <label className="flex items-center gap-2 min-h-[44px] text-sm text-gray-800 dark:text-gray-100 cursor-pointer"><input type="checkbox" className="w-5 h-5" checked={on} onChange={(e) => set(e.target.checked)} />{label}</label>;
}

function Business({ st }: { st: DocSettings }) {
  const { t } = useTranslation(); const qc = useQueryClient();
  const [b, setB] = useState(st.business);
  useEffect(() => setB(st.business), [st.business]);
  const save = useMutation({ mutationFn: () => documentsApi.saveSettings({ business: b }), onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['doc-settings'] }); }, onError: () => toast.error(t('common.error')) });
  const f = (k: keyof typeof b, l: string, ltr = false) => <div><span className={lab}>{l}</span><input className={inp} dir={ltr ? 'ltr' : undefined} value={b[k]} onChange={(e) => setB({ ...b, [k]: e.target.value })} /></div>;
  return (
    <div className={card}>
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('docs.business')}</h2>
      <p className="text-sm text-gray-500">{t('docs.businessHelp')}</p>
      <div className="grid sm:grid-cols-2 gap-3">{f('name', t('docs.bName'))}{f('legalName', t('docs.bLegal'))}{f('taxId', t('docs.bTax'), true)}{f('phone', t('docs.phone'), true)}{f('address', t('docs.bAddress'))}{f('email', 'Email', true)}</div>
      {f('footer', t('docs.bFooter'))}
      <button className={primary} disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</button>
    </div>
  );
}

function Types({ st }: { st: DocSettings }) {
  const { t } = useTranslation(); const qc = useQueryClient();
  const [rows, setRows] = useState(st.types);
  useEffect(() => setRows(st.types), [st.types]);
  const set = (type: PrintType, patch: any) => setRows((p) => p.map((r) => (r.type === type ? { ...r, ...patch } : r)));
  const save = useMutation({ mutationFn: () => documentsApi.saveSettings({ types: rows }), onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['doc-settings'] }); }, onError: () => toast.error(t('common.error')) });
  return (
    <div className={card}>
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('docs.types')}</h2>
      <p className="text-sm text-gray-500">{t('docs.typesHelp')}</p>
      {rows.map((r) => (
        <div key={r.type} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-semibold text-gray-900 dark:text-gray-100">{t(`docs.type.${r.type}`)}</span>
            {r.kind !== 'report' && <Check on={r.enabled} set={(v) => set(r.type, { enabled: v })} label={t('docs.enabled')} />}
          </div>
          <div className="grid sm:grid-cols-4 gap-3 items-end">
            <div className="sm:col-span-2"><span className={lab}>{t('docs.defaultPrinter')}</span>
              <select className={inp} value={r.printerId ?? ''} onChange={(e) => set(r.type, { printerId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{t('docs.askEachTime')}</option>
                {st.printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></div>
            <div><span className={lab}>{t('docs.copies')}</span><NumInput className={inp} dir="ltr" integer value={r.copies} onChange={(e) => set(r.type, { copies: Number(e.target.value) || 1 })} /></div>
            {r.kind !== 'report' && <div><span className={lab}>{t('docs.nextNo')}</span><NumInput className={inp} dir="ltr" integer value={r.startNo} onChange={(e) => set(r.type, { startNo: Number(e.target.value) || 1 })} /></div>}
          </div>
          {(r.type === 'receipt' || r.type === 'invoice_receipt') && <Check on={r.autoPrint} set={(v) => set(r.type, { autoPrint: v })} label={t('docs.autoPrint')} />}
          {r.kind !== 'report' && <p className="text-xs text-gray-400">{t('docs.lastNo', { n: r.lastNo })}</p>}
        </div>
      ))}
      {!st.printers.length && <p className="text-sm text-amber-600">{t('docs.noPrinters')}</p>}
      <button className={primary} disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</button>
    </div>
  );
}

function Devices({ st }: { st: DocSettings }) {
  const { t } = useTranslation(); const qc = useQueryClient();
  const [map, setMap] = useState<Record<number, Partial<Record<PrintType, number>>>>({});
  useEffect(() => setMap(Object.fromEntries(st.terminals.map((x) => [x.id, { ...x.map }]))), [st.terminals]);
  const types = st.types.filter((x) => x.enabled);
  const save = useMutation({
    mutationFn: () => documentsApi.saveSettings({ terminalPrinters: st.terminals.flatMap((x) => types.map((ty) => ({ terminalId: x.id, type: ty.type, printerId: map[x.id]?.[ty.type] ?? null }))) }),
    onSuccess: () => { toast.success(t('common.save')); qc.invalidateQueries({ queryKey: ['doc-settings'] }); }, onError: () => toast.error(t('common.error')),
  });
  return (
    <div className={card}>
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('docs.devices')}</h2>
      <p className="text-sm text-gray-500">{t('docs.devicesHelp')}</p>
      {st.terminals.map((x) => (
        <div key={x.id} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
          <div className="font-semibold text-gray-900 dark:text-gray-100">{x.name}</div>
          <div className="grid sm:grid-cols-2 gap-3">
            {types.map((ty) => (
              <div key={ty.type}><span className={lab}>{t(`docs.type.${ty.type}`)}</span>
                <select className={inp} value={map[x.id]?.[ty.type] ?? ''} onChange={(e) => setMap({ ...map, [x.id]: { ...map[x.id], [ty.type]: e.target.value ? Number(e.target.value) : undefined } })}>
                  <option value="">{ty.printerId ? t('docs.useDefault', { name: st.printers.find((p) => p.id === ty.printerId)?.name ?? '' }) : t('docs.noPrint')}</option>
                  {st.printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select></div>
            ))}
          </div>
        </div>
      ))}
      <button className={primary} disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</button>
    </div>
  );
}

/** The last 20 sends of documents: when, to which number, and what the gateway answered — so a message that never arrived can be traced. */
function MessageLog({ refresh }: { refresh: string }) {
  const { t, i18n } = useTranslation();
  const { data = [], refetch } = useQuery({ queryKey: ['doc-messages'], queryFn: documentsApi.recentMessages });
  useEffect(() => { refetch(); }, [refresh]);      // eslint-disable-line react-hooks/exhaustive-deps
  if (!data.length) return null;
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
      <div className="px-3 py-2 bg-gray-50 dark:bg-gray-900/40 font-bold text-sm text-gray-700 dark:text-gray-200">{t('docs.msgLog')}</div>
      <div className="divide-y divide-gray-100 dark:divide-gray-700 max-h-72 overflow-y-auto">
        {data.map((m) => (
          <div key={m.id} className="px-3 py-2 text-xs space-y-0.5">
            <div className="flex gap-2 flex-wrap items-center"><span className={m.status === 'sent' ? 'text-green-600 font-bold' : 'text-red-600 font-bold'}>{m.status === 'sent' ? '✓' : '✗'} {m.channel.toUpperCase()}</span>
              <span dir="ltr" className="tabular-nums">{m.phone}</span><span className="text-gray-500">{t(`docs.type.${m.docType}`)} #{m.number}</span>
              <span className="text-gray-400 ms-auto" dir="ltr">{new Date(m.createdAt).toLocaleString(i18n.language)}</span></div>
            <div dir="ltr" className="font-mono text-gray-600 dark:text-gray-300 break-all">{m.response}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Messaging() {
  const { t } = useTranslation();
  const { data } = useQuery({ queryKey: ['messaging'], queryFn: documentsApi.messaging });
  const [m, setM] = useState<MessagingSettings | null>(null);
  const defaults = data?.defaults;
  const [phone, setPhone] = useState(''); const [result, setResult] = useState(''); const [mailTo, setMailTo] = useState('');
  useEffect(() => { if (data) setM(data); }, [data]);
  const save = useMutation({ mutationFn: () => documentsApi.saveMessaging(m!), onSuccess: () => toast.success(t('common.save')), onError: () => toast.error(t('common.error')) });
  if (!m) return null;
  const set = (patch: Partial<MessagingSettings>) => setM({ ...m, ...patch });
  const test = async (ch: 'sms' | 'whatsapp') => {
    setResult('…');
    try { await documentsApi.saveMessaging(m); const r = await documentsApi.testMessaging(ch, phone); setResult(`${r.ok ? '✅' : '❌'} ${r.status || ''} ${r.response}`); } catch { setResult('❌ ' + t('common.error')); }
  };
  const mono = `${inp} font-mono text-sm`;
  const mail = m.mail || { mailOn: false, smtpHost: '', smtpPort: 587, smtpSecure: false, smtpUser: '', smtpPass: '', mailFrom: '' };
  const setMail = (patch: Partial<typeof mail>) => set({ mail: { ...mail, ...patch } });
  const ftp = m.ftp || { ftpOn: false, ftpHost: '', ftpPort: 21, ftpSecure: false, ftpSelfSigned: false, ftpUser: '', ftpPass: '', ftpDir: '/', ftpUrl: '', ftpKeepDays: 14 };
  const setFtp = (patch: Partial<typeof ftp>) => set({ ftp: { ...ftp, ...patch } });
  const testFtp = async () => {
    setResult('…');
    try { await documentsApi.saveMessaging(m); const r = await documentsApi.testFtp(); setResult(`${r.ok ? '✅' : '❌'} ${r.response}`); } catch { setResult('❌ ' + t('common.error')); }
  };
  const testMail = async () => {
    setResult('…');
    try { await documentsApi.saveMessaging(m); const r = await documentsApi.testEmail(mailTo); setResult(`${r.ok ? '✅' : '❌'} ${r.response}`); } catch { setResult('❌ ' + t('common.error')); }
  };
  return (
    <div className={card}>
      <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('docs.messaging')}</h2>
      <p className="text-sm text-gray-500">{t('docs.messagingHelp')}</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <div><span className={lab}>{t('docs.gwUrl')}</span><input className={inp} dir="ltr" value={m.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} /></div>
        <div><span className={lab}>{t('docs.gwSender')}</span><input className={inp} dir="ltr" value={m.sender} onChange={(e) => set({ sender: e.target.value })} /></div>
        <div><span className={lab}>{t('docs.gwWaFrom')}</span><input className={inp} dir="ltr" placeholder="972501234567" value={m.waFrom} onChange={(e) => set({ waFrom: e.target.value })} /></div>
        <div><span className={lab}>{t('docs.gwHeader')}</span><input className={inp} dir="ltr" value={m.authHeader} onChange={(e) => set({ authHeader: e.target.value })} /></div>
        <div><span className={lab}>{t('docs.gwKey')}</span><input className={inp} dir="ltr" value={m.apiKey} onChange={(e) => set({ apiKey: e.target.value })} /></div>
        <div><span className={lab}>{t('docs.gwUser')}</span><input className={inp} dir="ltr" value={m.username} onChange={(e) => set({ username: e.target.value })} /></div>
        <div><span className={lab}>{t('docs.gwPass')}</span><input className={inp} dir="ltr" type="password" value={m.password} onChange={(e) => set({ password: e.target.value })} /></div>
      </div>
      <div><span className={lab}>{t('docs.publicUrl')}</span><input className={inp} dir="ltr" placeholder="https://pos.example.com" value={m.publicUrl} onChange={(e) => set({ publicUrl: e.target.value })} /><p className="text-xs text-gray-400 mt-1">{t('docs.publicUrlHelp')}</p></div>

      {(['sms', 'whatsapp'] as const).map((ch) => {
        const on = ch === 'sms' ? m.smsOn : m.waOn, path = ch === 'sms' ? m.smsPath : m.waPath, body = ch === 'sms' ? m.smsBody : m.waBody;
        return (
          <div key={ch} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
            <Check on={on} set={(v) => set(ch === 'sms' ? { smsOn: v } : { waOn: v })} label={ch === 'sms' ? t('docs.smsOn') : t('docs.waOn')} />
            <div><span className={lab}>{t('docs.reqPath')}</span><input className={mono} dir="ltr" value={path} onChange={(e) => set(ch === 'sms' ? { smsPath: e.target.value } : { waPath: e.target.value })} /></div>
            <div><span className={lab}>{t('docs.reqBody')}</span><textarea className={`${mono} min-h-[96px] py-2`} dir="ltr" value={body} onChange={(e) => set(ch === 'sms' ? { smsBody: e.target.value } : { waBody: e.target.value })} /></div>
          </div>
        );
      })}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
        <Check on={mail.mailOn} set={(v) => setMail({ mailOn: v })} label={t('docs.mailOn')} />
        <h3 className="font-semibold text-gray-900 dark:text-gray-100">{t('docs.mailHead')}</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <div><span className={lab}>{t('docs.smtpHost')}</span><input className={inp} dir="ltr" placeholder="smtp.example.com" value={mail.smtpHost} onChange={(e) => setMail({ smtpHost: e.target.value })} /></div>
          <div><span className={lab}>{t('docs.smtpPort')}</span><input className={inp} dir="ltr" inputMode="numeric" value={mail.smtpPort} onChange={(e) => setMail({ smtpPort: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></div>
          <div><span className={lab}>{t('docs.smtpUser')}</span><input className={inp} dir="ltr" autoComplete="off" value={mail.smtpUser} onChange={(e) => setMail({ smtpUser: e.target.value })} /></div>
          <div><span className={lab}>{t('docs.smtpPass')}</span><input className={inp} dir="ltr" type="password" autoComplete="new-password" value={mail.smtpPass} onChange={(e) => setMail({ smtpPass: e.target.value })} /></div>
          <div><span className={lab}>{t('docs.mailFrom')}</span><input className={inp} dir="ltr" placeholder="pos@example.com" value={mail.mailFrom} onChange={(e) => setMail({ mailFrom: e.target.value })} /></div>
        </div>
        <Check on={mail.smtpSecure} set={(v) => setMail({ smtpSecure: v })} label={t('docs.smtpSecure')} />
        <div className="flex gap-2 flex-wrap items-center">
          <input className={`${inp} !w-56`} dir="ltr" inputMode="email" placeholder={t('docs.emailTo')} value={mailTo} onChange={(e) => setMailTo(e.target.value)} />
          <button className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100 disabled:opacity-40" disabled={!mailTo} onClick={testMail}>{t('docs.testEmail')}</button>
        </div>
      </div>
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
        <Check on={ftp.ftpOn} set={(v) => setFtp({ ftpOn: v })} label={t('docs.ftpOn')} />
        <h3 className="font-semibold text-gray-900 dark:text-gray-100">{t('docs.ftpHead')}</h3>
        <p className="text-xs text-gray-500">{t('docs.ftpHelp')}</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <div><span className={lab}>{t('docs.ftpHost')}</span><input className={inp} dir="ltr" placeholder="ftp.example.com" value={ftp.ftpHost} onChange={(e) => setFtp({ ftpHost: e.target.value })} /></div>
          <div><span className={lab}>{t('docs.ftpPort')}</span><input className={inp} dir="ltr" inputMode="numeric" value={ftp.ftpPort} onChange={(e) => setFtp({ ftpPort: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></div>
          <div><span className={lab}>{t('docs.ftpUser')}</span><input className={inp} dir="ltr" autoComplete="off" value={ftp.ftpUser} onChange={(e) => setFtp({ ftpUser: e.target.value })} /></div>
          <div><span className={lab}>{t('docs.ftpPass')}</span><input className={inp} dir="ltr" type="password" autoComplete="new-password" value={ftp.ftpPass} onChange={(e) => setFtp({ ftpPass: e.target.value })} /></div>
          <div><span className={lab}>{t('docs.ftpDir')}</span><input className={inp} dir="ltr" placeholder="/statements" value={ftp.ftpDir} onChange={(e) => setFtp({ ftpDir: e.target.value })} /></div>
          <div><span className={lab}>{t('docs.ftpKeep')}</span><input className={inp} dir="ltr" inputMode="numeric" value={ftp.ftpKeepDays} onChange={(e) => setFtp({ ftpKeepDays: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></div>
        </div>
        <div><span className={lab}>{t('docs.ftpUrl')}</span><input className={inp} dir="ltr" placeholder="https://analyzadata.co.il/statements" value={ftp.ftpUrl} onChange={(e) => setFtp({ ftpUrl: e.target.value })} /></div>
        <Check on={ftp.ftpSecure} set={(v) => setFtp({ ftpSecure: v })} label={t('docs.ftpSecure')} />
        {ftp.ftpSecure && <Check on={ftp.ftpSelfSigned} set={(v) => setFtp({ ftpSelfSigned: v })} label={t('docs.ftpSelf')} />}
        <button className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100" onClick={testFtp}>{t('docs.testFtp')}</button>
      </div>
      {defaults && <button type="button" className="min-h-[44px] px-4 rounded-xl border border-amber-500 text-amber-700 dark:text-amber-300 font-semibold" onClick={() => set({ ...defaults })}>{t('docs.resetPulseem')}</button>}
      <p className="text-xs text-gray-400" dir="ltr">{'{{phone}} {{phoneIntl}} {{message}} {{link}} {{sender}} {{user}} {{pass}} {{ref}}'}</p>
      <div className="flex gap-2 flex-wrap items-center">
        <button className={primary} disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</button>
        <input className={`${inp} !w-44`} dir="ltr" inputMode="tel" placeholder={t('docs.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100 disabled:opacity-40" disabled={!phone} onClick={() => test('sms')}>{t('docs.testSms')}</button>
        <button className="min-h-[44px] px-4 rounded-xl border border-gray-300 dark:border-gray-600 font-semibold text-gray-800 dark:text-gray-100 disabled:opacity-40" disabled={!phone} onClick={() => test('whatsapp')}>{t('docs.testWa')}</button>
      </div>
      <MessageLog refresh={result} />
      {result && <pre dir="ltr" className="text-xs bg-gray-100 dark:bg-gray-900 rounded-xl p-3 whitespace-pre-wrap break-all text-gray-700 dark:text-gray-200">{result}</pre>}
    </div>
  );
}

export default function DocumentsEditor() {
  const { data: st } = useQuery({ queryKey: ['doc-settings'], queryFn: documentsApi.settings });
  if (!st) return null;
  return <div className="space-y-4"><Business st={st} /><Devices st={st} /><Types st={st} /><Messaging /></div>;
}
