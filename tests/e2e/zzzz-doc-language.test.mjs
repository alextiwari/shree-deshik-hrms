// Issue #36 phase 6 — downloaded PDF / Excel headings follow the chosen language (X-Lang header); data is never translated; English stays default.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function raw(who, path, lang) {
  const headers = { Authorization: `Bearer ${T[who]}` }; if (lang) headers['X-Lang'] = lang;
  const r = await fetch(API + path, { headers }); return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
}
async function login(email) {
  const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const b = await r.json(); assert.equal(r.status, 201, JSON.stringify(b)); return b.accessToken ?? b.access_token ?? b.token;
}
before(async () => { T.hr = await login('hr@shreedeshik.demo'); });

async function headerRow(buf) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const ws = wb.worksheets[0]; return { title: ws.getRow(2).getCell(1).value, cols: ws.getRow(6).values.slice(1) }; }

test('leave report Excel: English by default, Hindi and Gujarati headings when chosen', async () => {
  const en = await raw('hr', '/leave/reports/pending?format=xlsx'); assert.equal(en.status, 200);
  const e = await headerRow(en.buf); assert.equal(e.title, 'Pending Approval Report'); assert.ok(e.cols.includes('Employee'), JSON.stringify(e.cols));
  const h = await headerRow((await raw('hr', '/leave/reports/pending?format=xlsx', 'hi')).buf);
  assert.equal(h.title, 'बाकी मंज़ूरी रिपोर्ट'); assert.ok(h.cols.includes('कर्मचारी'), JSON.stringify(h.cols)); assert.equal(h.cols.length, e.cols.length, 'same columns');
  const g = await headerRow((await raw('hr', '/leave/reports/pending?format=xlsx', 'gu')).buf);
  assert.equal(g.title, 'બાકી મંજૂરી રિપોર્ટ'); assert.ok(g.cols.includes('કર્મચારી'));
  const odd = await headerRow((await raw('hr', '/leave/reports/pending?format=xlsx', 'fr')).buf); assert.equal(odd.title, 'Pending Approval Report', 'unknown language = English');
});

test('PDFs use a Hindi / Gujarati font when chosen, English font otherwise', async () => {
  for (const [lang, font] of [[undefined, 'DejaVuSans'], ['hi', 'NotoSansDevanagari'], ['gu', 'NotoSansGujarati']]) {
    const r = await raw('hr', '/leave/reports/monthly?format=pdf', lang); assert.equal(r.status, 200);
    assert.equal(r.buf.subarray(0, 5).toString(), '%PDF-'); assert.ok(r.buf.includes(font), `${lang ?? 'en'} → ${font}`);
  }
  const runs = await (await fetch(API + '/payroll/runs', { headers: { Authorization: `Bearer ${T.hr}` } })).json();
  const run = Array.isArray(runs) ? runs.find(x => x.id) : null;
  if (run) {
    const items = (await (await fetch(API + `/payroll/runs/${run.id}`, { headers: { Authorization: `Bearer ${T.hr}` } })).json())?.items ?? [];
    if (items[0]) {
      const p = await raw('hr', `/payslips/${items[0].id}.pdf`, 'hi'); assert.equal(p.status, 200); assert.ok(p.buf.includes('NotoSansDevanagari'), 'Hindi payslip font');
      const q = await raw('hr', `/payslips/${items[0].id}.pdf`); assert.equal(q.status, 200); assert.ok(q.buf.includes('DejaVuSans'), 'English payslip unchanged');
    }
  }
});
