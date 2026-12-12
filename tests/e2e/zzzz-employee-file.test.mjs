// Issue #37 — complete employee file: blocked with reasons until profile + required documents are done, HR only, combined PDF, audit.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const ids = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const buf = Buffer.from(await r.arrayBuffer()); let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: r.status, body: json, buf };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const form = (fields, file, name, type) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, String(v)); f.append('file', new Blob([file], { type }), name); return f; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let PDF;
before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  for (const e of ok(await api('admin', 'GET', '/employees'))) ids[e.first_name.toLowerCase()] = e.id;
  const d = await PDFDocument.create(); d.addPage([300, 300]); d.addPage([300, 300]); PDF = Buffer.from(await d.save());
});

test('not ready: reasons shown, PDF refused; employees cannot export', async () => {
  ok(await api('hr', 'PUT', '/settings/employee-file', { required_docs: ['aadhaar', 'pan', 'bank_passbook'] }));
  const s = ok(await api('hr', 'GET', `/employees/${ids.ravi}/file-status`));
  assert.equal(s.eligible, false); assert.ok(s.reasons.some(r => /^Document: /.test(r)), JSON.stringify(s.reasons));
  const r = await api('hr', 'GET', `/employees/${ids.ravi}/file.pdf`); assert.equal(r.status, 409); assert.ok(r.body.errors.length > 0);
  assert.equal((await api('ravi', 'GET', `/employees/${ids.ravi}/file.pdf`)).status, 403, 'employee cannot export even own file');
  assert.equal((await api('ravi', 'GET', `/employees/${ids.ravi}/file-status`)).status, 403);
  const mine = ok(await api('ravi', 'GET', '/me/file-status')); assert.equal(mine.required.length, 3); assert.ok(!('documents' in mine));
  assert.equal((await api('hr', 'PUT', '/settings/employee-file', { required_docs: ['nope'] })).status, 400);
});

test('ready after profile + verified documents: one combined PDF, logged', async () => {
  ok(await api('admin', 'PATCH', `/employees/${ids.ravi}`, { date_of_birth: '1990-01-15', address: 'Vapi, Gujarat', emergency_contact_name: 'Sita', emergency_contact_phone: '9800000011',
    phone: '9800000010', ifsc: 'SBIN0000001', bank_name: 'SBI', bank_account: '123456789012', pan: 'ABCDE1234F', aadhaar: '234123412346' }));
  await api('ravi', 'POST', '/me/family', { name: 'File Test Mother', relation: 'Mother', date_of_birth: '1965-01-01' });
  ok(await api('ravi', 'POST', '/me/photo', form({}, PNG, 'me.png', 'image/png')));
  // employee uploads the PAN: waits for HR verification
  const f = ok(await api('ravi', 'POST', '/me/files?purpose=document', form({}, PNG, 'pan.png', 'image/png')));
  const pan = ok(await api('ravi', 'POST', '/me/documents', { doc_type: 'pan', file_id: f.id }));
  let s = ok(await api('hr', 'GET', `/employees/${ids.ravi}/file-status`));
  assert.equal(s.required.find(x => x.key === 'pan').status, 'pending'); assert.equal(s.eligible, false);
  ok(await api('hr', 'POST', `/employees/${ids.ravi}/documents/${pan.id}/verify`, { status: 'verified' }));
  // HR uploads are verified straight away
  ok(await api('hr', 'POST', `/employees/${ids.ravi}/documents`, form({ doc_type: 'Aadhaar Card' }, PDF, 'aadhaar.pdf', 'application/pdf')));
  ok(await api('hr', 'POST', `/employees/${ids.ravi}/documents`, form({ doc_type: 'Bank passbook' }, PNG, 'passbook.png', 'image/png')));
  s = ok(await api('hr', 'GET', `/employees/${ids.ravi}/file-status`));
  assert.equal(s.eligible, true, JSON.stringify(s.reasons)); assert.equal(s.profile_percent, 100);

  const r = await api('hr', 'GET', `/employees/${ids.ravi}/file.pdf?action=print`); assert.equal(r.status, 200);
  const doc = await PDFDocument.load(r.buf); assert.ok(doc.getPageCount() >= 1 + 2 + 1 + 1, `summary + 2 aadhaar pages + pan + passbook → ${doc.getPageCount()}`);
  assert.ok(!r.buf.includes('234123412346'), 'full Aadhaar is never written in the summary');
  const logs = ok(await api('admin', 'GET', '/audit-logs?search=employee_file_print')); assert.ok(logs.some(l => String(l.entity_id) === String(ids.ravi)));
});
