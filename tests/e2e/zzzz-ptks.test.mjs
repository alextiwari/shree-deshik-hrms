// PTKS petty cash: the Google Sheet is the book; the server only passes lines on. Google is replaced by a small local server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; let fake, billsOn = false; const seen = [];
const URL_OK = 'https://script.google.com/macros/s/AKfycbTestTestTestTestTest/exec';
const book = [{ tab: 'Nov 2026', line: 8, dated: true, date: '2026-11-03', side: 'OUT', name: 'Sample Traders', amount: 19690, type: 'Bathroom', remarks: '' }, { tab: 'Dec 2026', line: 18, dated: true, date: '2026-12-24', side: 'IN', name: 'Buyer One', amount: 150000, type: '', remarks: '' }, { tab: 'Dec 2025', line: 8, dated: true, date: '2025-12-03', side: 'OUT', name: 'Labour', amount: 200000, type: 'Labour', remarks: '' }];
async function api(who, method, path, body) {
  const headers = {}; if (T[who]) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = r => { assert.ok(r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
before(async () => {
  fake = http.createServer((q, s) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { const x = JSON.parse(b); seen.push({ path: q.url, ...x });
    let a; if (x.key !== 'right-key') a = { ok: false, code: 'KEY', message: 'The key is wrong' };
    else if (x.action === 'ping') a = { ok: true, name: 'Test book' };
    else if (x.action === 'list') a = { ok: true, bill_photos: billsOn, rows: book, zeros: ['2026-11-30'], names_in: ['Buyer One'], names_out: ['Labour'], types: ['Labour'] };
    else if (x.action === 'edit' || x.action === 'delete') { const i = book.findIndex(r => r.line === x.old.line && r.tab === x.old.tab && r.name === x.old.name && r.amount === x.old.amount); if (i < 0) a = { ok: false, code: 'CHANGED', message: 'This entry was changed in the sheet' }; else { if (x.action === 'delete') book.splice(i, 1); else Object.assign(book[i], { name: x.name, amount: x.amount, remarks: x.remarks ?? '', ...(x.bills && { bills: x.bills }) }); a = { ok: true, tab: x.old.tab, line: x.old.line }; } }
    else if (!x.allow_duplicate && book.some(r => r.date === x.date && r.name === x.name && r.amount === x.amount)) a = { ok: false, code: 'DUPLICATE', message: 'Dec 2026, line 18' };
    else { book.push({ tab: 'Dec 2026', line: 19, dated: true, date: x.date, side: x.side, name: x.name, amount: x.amount, type: x.type ?? '', remarks: x.remarks ?? '', bills: x.bills ?? [] }); a = { ok: true, tab: 'Dec 2026', line: 19 }; }
    s.end(JSON.stringify(a)); }); });
  await new Promise(r => fake.listen(54396, '127.0.0.1', r));
  for (const k of ['admin', 'ravi']) T[k] = ok(await api(null, 'POST', '/auth/login', { email: `${k}@shreedeshik.demo`, password: PW })).token;
});
after(() => { fake.closeAllConnections(); fake.close(); });

test('connect: only a Google script link, only with the right key, only by an admin', async () => {
  assert.equal((await api('admin', 'GET', '/ptks')).status, 503);
  assert.equal((await api('admin', 'POST', '/ptks/settings', { url: 'http://127.0.0.1:54396/x', key: 'right-key' })).status, 400);
  assert.equal((await api('admin', 'POST', '/ptks/settings', { url: URL_OK, key: 'wrong' })).status, 400);
  assert.equal(ok(await api('admin', 'GET', '/ptks/settings')).connected, false, 'a wrong key is not saved');
  assert.equal((await api('ravi', 'POST', '/ptks/settings', { url: URL_OK, key: 'right-key' })).status, 403);
  const s = ok(await api('admin', 'POST', '/ptks/settings', { url: URL_OK, key: 'right-key' })); assert.equal(s.connected, true); assert.equal(s.sheet, 'Test book');
  assert.ok(!JSON.stringify(s).includes('right-key'), 'the key never comes back');
});

test('book: totals, balance and newest first', async () => {
  const b = ok(await api('admin', 'GET', '/ptks?fresh=1'));
  assert.deepEqual([b.total_in, b.total_out, b.balance], [150000, 219690, -69690]); assert.deepEqual(b.rows.map(r => r.date), ['2026-12-24', '2026-11-03', '2025-12-03']);
});

test('entry goes to the sheet; a duplicate is asked first; bad input never reaches the sheet', async () => {
  const e = { id: randomUUID(), side: 'IN', date: '2026-12-24', name: 'Buyer One', amount: 150000 };
  const d = await api('admin', 'POST', '/ptks/entry', e); assert.equal(d.status, 409); assert.match(d.body.message, /line 18/);
  assert.equal(ok(await api('admin', 'POST', '/ptks/entry', { ...e, allow_duplicate: true })).tab, 'Dec 2026');
  assert.equal(ok(await api('admin', 'GET', '/ptks')).total_in, 300000, 'the new line is seen at once');
  const n = seen.length;
  for (const bad of [{ amount: 0 }, { amount: -5 }, { side: 'X' }, { date: '31-12-2026' }, { name: '' }, { name: '=IMPORTXML("x")' }, { remarks: '+1' }, { id: 'x' }]) assert.equal((await api('admin', 'POST', '/ptks/entry', { ...e, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal(seen.length, n);
});

test('edit and delete: only the line that was shown', async () => {
  const r = ok(await api('admin', 'GET', '/ptks?fresh=1')).rows.find(x => x.name === 'Sample Traders'); const old = { tab: r.tab, line: r.line, side: r.side, date: r.date, name: r.name, amount: r.amount };
  const n = { side: 'OUT', date: r.date, name: r.name, amount: 20000 };
  ok(await api('admin', 'POST', '/ptks/entry/edit', { id: randomUUID(), ...n, old })); assert.equal(ok(await api('admin', 'GET', '/ptks')).total_out, 220000);
  assert.equal((await api('admin', 'POST', '/ptks/entry/edit', { id: randomUUID(), ...n, old })).status, 400, 'the old amount is gone, so nothing is changed');
  assert.equal((await api('admin', 'POST', '/ptks/entry/delete', { id: randomUUID() })).status, 400);
  ok(await api('admin', 'POST', '/ptks/entry/delete', { id: randomUUID(), old: { ...old, amount: 20000 } })); assert.equal(ok(await api('admin', 'GET', '/ptks')).total_out, 200000);
});

test('print: A4 PDF of one month, several, or all', async () => {
  const pdf = async (who, q) => { const r = await fetch(`${API}/ptks/print.pdf${q}`, { headers: { Authorization: `Bearer ${T[who]}` } }); const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, type: r.headers.get('content-type'), text: b.toString('latin1') }; };
  const pages = p => (p.text.match(/\/Type \/Page\b/g) ?? []).length;
  const one = await pdf('admin', '?months=2026-12'); assert.equal(one.status, 200); assert.equal(one.type, 'application/pdf'); assert.ok(one.text.startsWith('%PDF')); assert.match(one.text, /MediaBox \[0 0 595\.28 841\.89\]/); assert.equal(pages(one), 1);
  assert.equal(pages(await pdf('admin', '?months=all')), 3, 'summary + two months');
  assert.equal((await pdf('admin', '?months=2026-05')).status, 400); assert.equal((await pdf('admin', '?months=abc')).status, 400); assert.equal((await pdf('ravi', '?months=all')).status, 403);
});

test('bill photo: goes up, stays with the entry, only admins open it', async () => {
  const up = async (who, buf, name) => { const f = new FormData(); f.append('file', new Blob([buf]), name); const r = await fetch(`${API}/ptks/bill`, { method: 'POST', headers: { Authorization: `Bearer ${T[who]}` }, body: f }); return { status: r.status, body: await r.json() }; };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  assert.equal((await up('admin', Buffer.from('not a picture at all'), 'a.jpg')).status, 400); assert.equal((await up('ravi', png, 'a.png')).status, 403);
  const id = ok(await up('admin', png, 'bill.png')).id;
  const e = { id: randomUUID(), side: 'OUT', date: '2026-12-31', name: 'With Bill', amount: 10, type: 'Other', bills: [id] };
  // a sheet without a BILL column: the link sits in the remarks, the app never shows it as text
  const view = async name => ok(await api('admin', 'GET', '/ptks?fresh=1')).rows.find(r => r.name === name); const inSheet = name => book.find(r => r.name === name);
  assert.equal(ok(await api('admin', 'GET', '/ptks?fresh=1')).bill_photos, true); const id2 = ok(await up('admin', png, 'bill2.png')).id;
  ok(await api('admin', 'POST', '/ptks/entry', { ...e, id: randomUUID(), name: 'Link Bill', remarks: 'pipe', bills: [id, id2] }));
  assert.match(inSheet('Link Bill').remarks, new RegExp(`^pipe https?://\\S+/ptks-bill/\\?f=${id.slice(0, 8)},${id2.slice(0, 8)}$`));
  let r = await view('Link Bill'); assert.equal(r.remarks, 'pipe'); assert.deepEqual(r.bills, [id, id2]);
  const chg = async x => { const { tab, line, side, date, name, amount } = await view('Link Bill'); ok(await api('admin', 'POST', '/ptks/entry/edit', { id: randomUUID(), side, date, name, amount, type: 'Other', old: { tab, line, side, date, name, amount }, ...x })); return view('Link Bill'); };
  inSheet('Link Bill').line = 77;
  r = await chg({ remarks: 'pipe 2 inch' }); assert.equal(r.remarks, 'pipe 2 inch'); assert.deepEqual(r.bills, [id, id2], 'bills stay when only the remark changes');
  r = await chg({ bills: [] }); assert.equal(r.remarks, ''); assert.ok(!r.bills?.length); r = await chg({ bills: [id] }); assert.deepEqual(r.bills, [id], 'a bill on an old entry');
  assert.deepEqual(ok(await api('admin', 'GET', `/ptks/bill/ids?f=${id2.slice(0, 8)},zz`)).ids, [id2]); assert.equal((await api('ravi', 'GET', `/ptks/bill/ids?f=${id.slice(0, 8)}`)).status, 403);
  billsOn = true; assert.equal(ok(await api('admin', 'GET', '/ptks?fresh=1')).bill_photos, true);
  assert.equal((await api('admin', 'POST', '/ptks/entry', { ...e, bills: [randomUUID()] })).status, 400, 'an unknown bill'); assert.equal((await api('admin', 'POST', '/ptks/entry', { ...e, bills: 'x' })).status, 400);
  ok(await api('admin', 'POST', '/ptks/entry', e)); assert.deepEqual(ok(await api('admin', 'GET', '/ptks')).rows.find(r => r.name === 'With Bill').bills, [id]);
  const open = async who => (await fetch(`${API}/files/${id}`, { headers: { Authorization: `Bearer ${T[who]}` } })).status;
  assert.equal(await open('admin'), 200); assert.equal(await open('ravi'), 403);
  T.accounts = ok(await api(null, 'POST', '/auth/login', { email: 'accounts@shreedeshik.demo', password: PW })).token; assert.equal(await open('accounts'), 403);
});

test('only Admin and Super Admin: nobody else, not even Founder, Director, HR or Accounts', async () => {
  let n = 0; for (const k of ['ravi', 'hr', 'accounts', 'site', 'pm', 'founder', 'director']) {
    const l = await api(null, 'POST', '/auth/login', { email: `${k}@shreedeshik.demo`, password: PW }); if (l.status >= 300) continue; T[k] = l.body.token; n++;
    for (const [m, p, b] of [['GET', '/ptks'], ['POST', '/ptks/entry', {}], ['POST', '/ptks/entry/edit', {}], ['POST', '/ptks/entry/delete', {}], ['POST', '/ptks/bill', {}], ['GET', '/ptks/settings'], ['POST', '/ptks/settings', {}]]) assert.equal((await api(k, m, p, b)).status, 403, `${k} ${p}`);
  }
  assert.ok(n >= 5);
});
