/**
 * Shva contract check: runs every Shva call of the app against a LOCAL stand-in server and compares what goes on the wire
 * (function name, parameter names, parameter ORDER, and the field names inside the AshGenXML request) with Shva's guide
 * ("שיטות העבודה עם אשראית EMV" 16.30, and the distributors' document).
 * Nothing leaves the machine. Run it before every change in services/shvaWeb.ts:   npx ts-node scripts/shva-contract-check.ts
 */
import https from 'https';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import { pool } from '../src/db/connection';
import { shvaChangePassword, shvaChangePasswordLogged, shvaTest, shvaKeyedCharge, shvaDeposit, shvaCancel } from '../src/services/shvaWeb';

// Function signatures exactly as in Shva's guide: name -> parameters in order (the result values come back as <name>Result and the "out" parameters)
const SPEC: Record<string, string[]> = {
  ChangePassword: ['MerchantNumber', 'UserName', 'Password', 'NewPassword'],           // 4.2.7
  GetTerminalData: ['MerchantNumber', 'UserName', 'Password'],                         // 4.2.8
  AshGenXML: ['MerchantNumber', 'UserName', 'Password', 'xmlStr'],                      // as shown on Shva's EmvRequest.asmx page (the guide's C# sample only gives positions)
  TransEMVEx: ['MerchantNumber', 'UserName', 'Password', 'DATA', 'UniqueValue'],       // 4.2.14
};
// Field names of the AshGenXML request (the "Request" record of the distributors' document), compared without case
const REQUEST_FIELDS = new Set(('addendum1 addendum2 address aid amount ashReasonCredit authorizationCodeManpik authorizationNo capDpa carNumber cardSeqNumber cashbackAmount cavvUcaf cellular city clientInputPan clubNumber commission '
  + 'conversionAmount conversionCurrency conversionRate creditTerms currency cvv2 deferMonths dueDate eci expirationDate fallback field55 firstPayment gasolineLiter gasolineType giftCode id indexPayment ipayAmount ipayCode ipayNumber '
  + 'ipayPercent mti noPayments notFirstPayment offerCode oilAmount oilLiter originalAmount originalAuthNum originalAuthSolekNum originalAuthorizationCodeManpik originalAuthorizationCodeSolek originalAuthorizedAmount '
  + 'originalLinkIncrAuth originalTranDate originalTranTime originalUid otp panEntryMode parameterJ productCode rrn sapakMutavNo selfServiceTrans serviceAmount shortData specialProjectCode specialProjectInfo1 speedometer '
  + 'stndOrdrFreq stndOrdrNo stndOrdrTotalNo stndOrdrTotalSum stndOrdrUniqueRef termNo tip tranType xid xmlStr zData zip').split(' ').map((s) => s.toLowerCase()));

type Seen = { action: string; method: string; params: { name: string; value: string }[] };
const seen: Seen[] = [];
let failures = 0;
const check = (ok: boolean, what: string) => { console.log(`${ok ? '  ok ' : ' FAIL'}  ${what}`); if (!ok) failures++; };
const NS = 'http://shva.co.il/xmlwebservices/';

let mode = ''; let depDebit = '10000';      // scripted behaviour of the stand-in for the failure scenarios
const ash = (code: number, status: string, des: string, extra = '') => `<AshGenXMLResult>${code}</AshGenXMLResult><xmlOutStr>${('<Output><ashStatus>' + status + '</ashStatus><ashStatusDes>' + des + '</ashStatusDes>' + extra + '</Output>').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</xmlOutStr>`;
function reply(method: string, body: string): string {
  const out: Record<string, string> = {
    ChangePassword: '<ChangePasswordResult>0</ChangePasswordResult>',
    GetTerminalData: `<GetTerminalDataResult>0</GetTerminalDataResult><TermDataXML>${'&lt;TerminalDetails&gt;&lt;TerminalName&gt;stand-in terminal&lt;/TerminalName&gt;&lt;/TerminalDetails&gt;'}</TermDataXML>`,
    AshGenXML: `<AshGenXMLResult>0</AshGenXMLResult><xmlOutStr>${'&lt;Output&gt;&lt;ashStatus&gt;0&lt;/ashStatus&gt;&lt;ashStatusDes&gt;OK&lt;/ashStatusDes&gt;&lt;pan&gt;4580000000001234&lt;/pan&gt;&lt;uid&gt;U1&lt;/uid&gt;&lt;authManpikNo&gt;0000541&lt;/authManpikNo&gt;&lt;cardName&gt;Visa&lt;/cardName&gt;&lt;tranRecord&gt;QUJDREVGRw==&lt;/tranRecord&gt;&lt;/Output&gt;'}</xmlOutStr>`,
    TransEMVEx: '<TransEMVExResult>0</TransEMVExResult><RefNumber>123456</RefNumber><Report>ok</Report><TotalDebitTransSum>' + depDebit + '</TotalDebitTransSum><TotalCreditTransSum>0</TotalCreditTransSum><TotalXML></TotalXML><BadTrans></BadTrans>',
  };
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method}Response xmlns="${NS}">${out[method] || ''}</${method}Response></soap:Body></soap:Envelope>`;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shva-contract-'));
  execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${dir}/k.pem -out ${dir}/c.pem -days 1 -subj "/CN=localhost" 2>/dev/null`);
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';                      // the stand-in uses a throw-away certificate; real Shva calls are not affected
  const server = https.createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const m = /<soap:Body><(\w+) xmlns="([^"]*)">([\s\S]*)<\/\1><\/soap:Body>/.exec(b);
      if (!m) { res.statusCode = 400; return res.end('bad'); }
      const params = [...m[3].matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)].map((x) => ({ name: x[1], value: x[2] }));
      seen.push({ action: String(req.headers.soapaction || ''), method: m[1], params });
      res.setHeader('content-type', 'text/xml');
      if (m[1] === 'AshGenXML' && mode) {
        if (mode === 'drop') return req.socket.destroy();                       // the answer is lost after the request was received
        if (mode === 'gw504') { res.statusCode = 504; return res.end('Gateway Timeout'); }
        const env = (x: string) => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><AshGenXMLResponse xmlns="${NS}">${x}</AshGenXMLResponse></soap:Body></soap:Envelope>`;
        if (mode === 's280') return res.end(env(ash(280, '280', 'timeout')));
        if (mode.startsWith('st')) return res.end(env(ash(0, mode.slice(2), 'x')));
        if (mode === 'empty') return res.end(env('<AshGenXMLResult></AshGenXMLResult>'));
        if (mode === 'cancelok') return res.end(env(ash(0, '0', 'OK')));
      }
      res.end(reply(m[1], b));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  const cfg = { baseUrl: `https://127.0.0.1:${port}/EMVRequest.asmx`, soapNamespace: NS, merchantNumber: '884272015', userName: 'OUNVM', password: 'Init1234a', termNo: '001', environment: 'test', access: 'fixed_ip' };

  console.log('1. ChangePassword'); await shvaChangePassword(cfg, 'NewPass2026!');
  console.log('2. GetTerminalData'); const t = await shvaTest(cfg); check(t.ok, 'a code-0 answer is read as success');
  console.log('3. AshGenXML (3 installments, with CVV, id, phone)');
  const ch = await shvaKeyedCharge({ amount: 100, currency: 'ILS', orderId: 1, installments: 3, cfg, keyed: { cardNumber: '4580000000001234', expMMYY: '1230', cvv: '123', holderId: '123456789', phone: '0501234567' } } as any);
  check(ch.approved && ch.last4 === '1234' && ch.authCode === '0000541', 'the answer (status, pan, authManpikNo) is read correctly');
  console.log('4. TransEMVEx (deposit)');
  const [ins]: any = await pool.execute("INSERT INTO card_terminals (branch_id, name, provider, config, is_active) VALUES (1, 'contract-check', 'shva_web', ?, 0)", [JSON.stringify(cfg)]);
  const [tr]: any = await pool.execute("SELECT id FROM shva_trans WHERE status = 'pending' ORDER BY id DESC LIMIT 1");
  if (tr.length) await pool.execute('UPDATE shva_trans SET terminal_id = ? WHERE id = ?', [ins.insertId, tr[0].id]);
  const dep = await shvaDeposit(ins.insertId); check(dep.ok && dep.sent === 1, `the deposit is accepted (${dep.message})`);
  check(/Shva totals: debit 10000, credit 0$/.test(dep.message), 'the deposit shows Shva\'s totals and they match ours');
  const ch2 = await shvaKeyedCharge({ amount: 100, currency: 'ILS', orderId: 1, installments: 1, cfg, branchId: 1, terminalRowId: ins.insertId, keyed: { cardNumber: '4580000000001234', expMMYY: '1230', cvv: '123' } } as any);
  depDebit = '9999'; const dep2 = await shvaDeposit(ins.insertId); depDebit = '10000';
  check(ch2.approved && !dep2.ok && /DIFFERENT/.test(dep2.message), `a total that differs from ours is flagged (${dep2.message})`);
  await pool.execute('DELETE FROM shva_trans WHERE terminal_id = ?', [ins.insertId]); await pool.execute('DELETE FROM card_terminals WHERE id = ?', [ins.insertId]);

  console.log('5. Phone-order failure scenarios (what the teller sees, and what is never done twice)');
  const kd = { cardNumber: '4580000000001234', expMMYY: '1230', cvv: '123' };
  const run = (lang: string) => shvaKeyedCharge({ amount: 50, currency: 'ILS', orderId: 1, installments: 1, lang, cfg, keyed: kd } as any);
  for (const [st, lang, re] of [['006', 'en', /security code|CVV/i], ['006', 'he', /קוד|CVV/], ['303', 'en', /phone|permission|not allowed/i], ['385', 'en', /ECI|security level|e-commerce/i], ['002', 'ru', /[а-яё]/i], ['001', 'ar', /[\u0600-\u06FF]/]] as [string, string, RegExp][]) {
    mode = 'st' + st; const r = await run(lang); const msg = r.message || "";
    check(!r.approved && re.test(msg) && msg.includes(`[Shva ${st}]`), `status ${st} (${lang}) is explained: "${msg}"`);
  }
  mode = 'empty'; { const r = await run('en').catch((e: any) => ({ approved: false, err: e })); check(!(r as any).approved, 'an empty / half answer is never read as an approval'); }
  for (const m2 of ['drop', 'gw504', 's280']) {
    mode = m2; let code = ''; try { await run('en'); } catch (e: any) { code = e?.code; }
    check(code === 'UNKNOWN_RESULT', `${m2}: a lost answer is reported as UNKNOWN_RESULT (got ${code || 'no error'}) — the card may have been charged`);
  }
  mode = '';
  const [[ti]]: any = [await pool.execute("INSERT INTO card_terminals (branch_id, name, provider, config, is_active) VALUES (1, 'contract-check-2', 'shva_web', ?, 0)", [JSON.stringify(cfg)])];
  const [cpi]: any = await pool.execute("INSERT INTO card_payments (branch_id, order_id, terminal_id, provider, status, amount) VALUES (1, 1, ?, 'shva_web', 'approved', 50)", [ti.insertId]);
  const ok2 = await shvaKeyedCharge({ amount: 50, currency: 'ILS', orderId: 1, installments: 1, lang: 'en', cfg, branchId: 1, terminalRowId: ti.insertId, cardPaymentId: cpi.insertId, keyed: kd } as any);
  check(ok2.approved, 'an approved charge is stored for the deposit');
  const [[st1]]: any = await pool.execute('SELECT * FROM shva_trans WHERE card_payment_id = ?', [cpi.insertId]);
  check(st1 && st1.uid === 'U1' && st1.auth_manpik === '0000541' && st1.amount_agorot === 5000 && st1.status === 'pending', 'uid, approval number and amount are kept for a later cancel');
  mode = 'gw504'; const bad = await shvaCancel(cpi.insertId, 'en'); mode = '';
  const [[st2]]: any = await pool.execute('SELECT status FROM shva_trans WHERE id = ?', [st1.id]);
  check(!bad.ok && st2.status === 'hold', 'a cancel with a lost answer leaves the record on HOLD (never deposited, retry possible)');
  const [[dep0]]: any = await pool.execute("SELECT COUNT(*) AS n FROM shva_trans WHERE terminal_id = ? AND status = 'pending'", [ti.insertId]); check(Number(dep0.n) === 0, 'a record on hold is not in the nightly deposit');
  mode = 'cancelok'; const good = await shvaCancel(cpi.insertId, 'en'); mode = '';
  const [[st3]]: any = await pool.execute('SELECT status, tran_enc FROM shva_trans WHERE id = ?', [st1.id]);
  check(good.ok && st3.status === 'cancelled' && !st3.tran_enc, 'a cancelled charge is marked cancelled and its sale record is wiped');
  check((await shvaCancel(cpi.insertId, 'en')).ok, 'cancelling twice is harmless');
  await pool.execute('UPDATE shva_trans SET status = ? WHERE id = ?', ['sent', st1.id]);
  check((await shvaCancel(cpi.insertId, 'en')).code === 'ALREADY_DEPOSITED', 'after the deposit it can not be cancelled (refund needed)');
  await pool.execute('DELETE FROM shva_trans WHERE terminal_id = ?', [ti.insertId]); await pool.execute('DELETE FROM card_payments WHERE id = ?', [cpi.insertId]); await pool.execute('DELETE FROM card_terminals WHERE id = ?', [ti.insertId]);

  console.log('\nComparing the wire with Shva\'s guide:');
  for (const s of seen) {
    const want = SPEC[s.method];
    check(!!want, `${s.method}: is a function of the guide`);
    if (!want) continue;
    const got = s.params.map((p) => p.name);
    check(JSON.stringify(got) === JSON.stringify(want), `${s.method}: parameters ${got.join(', ')}  (guide: ${want.join(', ')})`);
    check(s.action === `"${NS}${s.method}"`, `${s.method}: SOAPAction ${s.action}`);
    check(s.params.find((p) => p.name === 'MerchantNumber')?.value === '0884272015', `${s.method}: merchant number sent as 10 digits`);
    if (s.method === 'AshGenXML') {
      const input = s.params.find((p) => p.name === 'xmlStr')!.value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
      const fields = [...input.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((x) => ({ n: x[1], v: x[2] }));
      const bad = fields.filter((f) => !REQUEST_FIELDS.has(f.n.toLowerCase()));
      check(bad.length === 0, `AshGenXML request fields all exist in the guide: ${fields.map((f) => f.n).join(', ')}${bad.length ? '   UNKNOWN: ' + bad.map((b) => b.n).join(', ') : ''}`);
      const v = (n: string) => fields.find((f) => f.n === n)?.v;
      if (v('Mti')) { check(v('Mti') === '420' && !!v('OriginalUid') && v('OriginalAmount') === v('Amount') && v('PanEntryMode') === '50', 'cancel = reversal (Mti 420) with OriginalUid and the same amount'); continue; }
      if (v('CreditTerms') === '1') { check(v('PanEntryMode') === '50' && ['5000', '10000'].includes(v('Amount') || '') && !v('NoPayments'), 'single payment: regular credit (1), no installment fields'); continue; }
      check(v('PanEntryMode') === '50' && v('CreditTerms') === '8' && v('Currency') === '376' && v('Amount') === '10000', 'phone order (50), installments (8), shekel (376), amount in agorot');
      check(v('NoPayments') === '2' && Number(v('FirstPayment')) + 2 * Number(v('NotFirstPayment')) === 10000, 'installments: 2 more payments after the first, and they add up to the total');
    }
    if (s.method === 'TransEMVEx') check(!!s.params.find((p) => p.name === 'UniqueValue')?.value, 'TransEMVEx: UniqueValue is filled');
  }
  check(!seen.some((s) => s.params.some((p) => p.name === 'OldPassword')), 'no call sends a field called OldPassword');

  console.log('\nThe transcript for Shva support (passwords must be masked):');
  const lg = await shvaChangePasswordLogged(cfg, 'NewPass2026!');
  const text = fs.readFileSync(lg.file, 'utf8');
  check(!text.includes('Init1234a') && !text.includes('NewPass2026!'), 'neither password appears in the log file');
  check(/<Password>\*\*\*\*\(9 chars\)<\/Password>/.test(text) && /<NewPassword>\*\*\*\*\(12 chars\)<\/NewPassword>/.test(text), 'the log shows <Password> and <NewPassword> masked');
  fs.rmSync(lg.file, { force: true });
  console.log('\nThe password rules of the guide (4.2.7):');
  for (const [pw, ok] of [['abc12345', true], ['Abcdef1!', true], ['12345678', false], ['abcdefgh', false], ['Abcd 1234', false], ['Abcd-1234', false], ['Abcd1234%', false]] as [string, boolean][]) {
    const r = await shvaChangePassword({ ...cfg, baseUrl: 'https://127.0.0.1:1/x' }, pw);
    const refused = /digits mixed/.test(r.message);
    check(refused === !ok, `"${pw}" is ${ok ? 'accepted' : 'refused'} before it is sent`);
  }
  server.close(); await pool.end();
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
