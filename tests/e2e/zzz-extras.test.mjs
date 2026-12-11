// Free extras: missed punch-out, variants, brochure reading (fake Gemini), site-visit QR, two-step login, Tally export, Shree business numbers, daily jobs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://hrms:hrms@127.0.0.1:54329/hrms' });
const sql = async (q, p = []) => (await db.query(q, p)).rows;
const T = {}; const S = {}; let fake;
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  let payload; if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
// RFC 6238 code, same as an authenticator app
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32dec = s => { let bits = 0, v = 0; const out = []; for (const ch of s) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
const totp = secret => { const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = crypto.createHmac('sha1', b32dec(secret)).update(msg).digest(); const o = h[h.length - 1] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };

before(async () => {
  await db.connect();
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', hr: 'hr@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
  S.p = ok(await api('admin', 'GET', '/crm/all-projects'))[0];
  fake = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const out = { project: { location: 'Sanjan, Valsad', rera_no: 'PR/GJ/VALSAD/TEST1', developer: 'Shree Deshik Infra', possession: 'Dec 2027' }, amenities: ['Club house', 'Garden', 'Gym'],
      variants: [{ name: '2BHK', category: 'Flat', config: '2 BHK', carpet_sqft: 640, saleable_sqft: 1050, per_floor: 3, count: 15 }, { name: '3BHK', category: 'Flat', config: '3 BHK', carpet_sqft: 890, saleable_sqft: 1420, per_floor: 1, count: 5 }],
      layout: { kind: 'tower', towers: [{ name: 'Z', floors: 5, from_floor: 1 }] }, notes: ['Prices not printed'] };
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }));
  }); }); await new Promise(r => fake.listen(54399, '127.0.0.1', r));
});
after(async () => { await api('admin', 'PUT', '/assistant/ai-settings', { enabled: false }); fake?.close(); await db.end(); });

test('missed punch-out: closed at shift end, GPS stopped, employee gives the real time, HR settles; after grace days it counts as half day', async () => {
  const me = ok(await api('ravi', 'GET', '/auth/me')); const eid = me.employee.id; const d = addDays(today, -1);
  await sql('DELETE FROM attendance WHERE employee_id=$1 AND work_date IN ($2,$3)', [eid, d, addDays(today, -6)]);
  const a = (await sql(`INSERT INTO attendance(employee_id, work_date, punch_in_at, source) VALUES ($1,$2,(($2::date + time '09:30') AT TIME ZONE 'Asia/Kolkata'),'mobile') RETURNING id`, [eid, d]))[0];
  await sql(`INSERT INTO attendance_sessions(attendance_id, employee_id, seq, in_at) VALUES ($1,$2,1,(($3::date + time '09:30') AT TIME ZONE 'Asia/Kolkata'))`, [a.id, eid, d]);
  const t = ok(await api('ravi', 'GET', '/me/attendance/today'));
  assert.equal(t.punched_in, false, 'new day: punch-in button, not yesterday\'s punch');
  assert.ok(t.missed_out.some(m => m.id === a.id), 'yesterday shows as punch-out missed');
  const row = (await sql('SELECT out_auto, out_missed, punch_out_at FROM attendance WHERE id=$1', [a.id]))[0]; assert.equal(row.out_auto, true); assert.equal(row.out_missed, 'pending'); assert.ok(row.punch_out_at);
  assert.equal((await api('ravi', 'POST', '/me/attendance/missed-out', { attendance_id: a.id, out_time: '08:00', reason: 'x' })).status, 400, 'out before in refused');
  ok(await api('ravi', 'POST', '/me/attendance/missed-out', { attendance_id: a.id, out_time: '18:45', reason: 'Phone battery dead' }));
  assert.equal((await api('ravi', 'POST', '/me/attendance/missed-out', { attendance_id: a.id, out_time: '18:45', reason: 'again' })).status, 400, 'sent only once');
  const list = ok(await api('hr', 'GET', '/attendance/missed-out')); const it = list.find(x => x.id === a.id); assert.equal(it.out_missed, 'filled'); assert.equal(String(it.requested_out).slice(0, 5), '18:45');
  ok(await api('hr', 'POST', `/attendance/missed-out/${a.id}/resolve`, { out_time: '18:45' }));
  const r2 = (await sql(`SELECT out_missed, to_char(punch_out_at AT TIME ZONE 'Asia/Kolkata','HH24:MI') t FROM attendance WHERE id=$1`, [a.id]))[0]; assert.equal(r2.out_missed, 'resolved'); assert.equal(r2.t, '18:45');
  // an old one never filled → half day (rule: 2 grace days)
  let old = addDays(today, -6); while ([0].includes(new Date(old + 'T00:00:00Z').getUTCDay())) old = addDays(old, -1);
  await sql('DELETE FROM attendance WHERE employee_id=$1 AND work_date=$2', [eid, old]);
  await sql(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, source, out_auto, out_missed) VALUES ($1,$2,(($2::date + time '09:30') AT TIME ZONE 'Asia/Kolkata'),(($2::date + time '19:00') AT TIME ZONE 'Asia/Kolkata'),'mobile',true,'pending')`, [eid, old]);
  const cal = ok(await api('ravi', 'GET', `/me/attendance?period=${old.slice(0, 7)}`)); const day = cal.days.find(x => x.date === old);
  assert.equal(day.status, 'half_day', JSON.stringify(day).slice(0, 300));
});

test('variants + brochure read by AI (preview, then apply): project details, amenities, variants, units by floor, tower plan', async () => {
  ok(await api('admin', 'PUT', '/assistant/ai-settings', { enabled: true, key: 'AIzaTEST_key_1234567890abcdef' }));
  const np = ok(await api('admin', 'POST', '/m/projects', { name: `Brochure Tower ${Date.now()}`, code: `BT${String(Date.now()).slice(-5)}` }));
  const fd = new FormData(); fd.append('file', new Blob([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')], { type: 'application/pdf' }), 'brochure.pdf');
  const r = ok(await api('admin', 'POST', `/crm/projects/${np.id}/brochure/read`, fd));
  assert.equal(r.variants.length, 2); assert.deepEqual(r.amenities, ['Club house', 'Garden', 'Gym']); assert.equal(r.project.rera_no, 'PR/GJ/VALSAD/TEST1');
  const pv = ok(await api('admin', 'POST', `/crm/projects/${np.id}/brochure/apply`, r)); assert.equal(pv.dry_run, true); assert.equal(pv.will_create, 20); assert.deepEqual(pv.by_variant, { '2BHK': 15, '3BHK': 5 });
  assert.ok(pv.sample.includes('Z-101') && pv.sample.includes('Z-104'));
  assert.equal(ok(await api('admin', 'GET', `/crm/projects/${np.id}/variants`)).length, 0, 'preview saves nothing');
  const ap = ok(await api('admin', 'POST', `/crm/projects/${np.id}/brochure/apply`, { ...r, dry_run: false })); assert.equal(ap.created, 20);
  const vs = ok(await api('admin', 'GET', `/crm/projects/${np.id}/variants`)); assert.equal(vs.find(v => v.name === '2BHK').units, 15); assert.equal(vs.find(v => v.name === '3BHK').available, 5);
  const p = (await sql('SELECT rera_no, location, site_plan, sale_info FROM projects WHERE id=$1', [np.id]))[0]; assert.equal(p.site_plan.kind, 'tower'); assert.deepEqual(p.sale_info.amenities, ['Club house', 'Garden', 'Gym']); assert.equal(p.rera_no, 'PR/GJ/VALSAD/TEST1');
  assert.equal(ok(await api('admin', 'POST', `/crm/projects/${np.id}/brochure/apply`, { ...r, dry_run: false })).created, 0, 'applying again never doubles units');
  // variant price → bulk edit uses it; inventory filter by variant
  const v2 = vs.find(v => v.name === '2BHK'); ok(await api('admin', 'PUT', `/crm/projects/${np.id}/variants`, { variants: vs.map(v => ({ id: v.id, name: v.name, category: v.category, config: v.config, carpet_sqft: v.carpet_sqft, saleable_sqft: v.saleable_sqft, ...(v.id === v2.id ? { rate_per_sqft: 3000 } : {}) })) }));
  const ids = ok(await api('admin', 'GET', `/crm/inventory/unit-ids?project_id=${np.id}&variant_id=${v2.id}`)); assert.equal(ids.length, 15);
  const be = ok(await api('admin', 'POST', '/crm/inventory/bulk-edit', { unit_ids: ids, set: { variant_id: v2.id }, price: { mode: 'variant', value: 0 }, dry_run: false })); assert.equal(be.changed, 15);
  assert.equal(ok(await api('admin', 'GET', `/crm/units/${ids[0]}/detail`)).unit.rate, 3150000, '1050 sq ft × ₹3000');
  assert.equal((await api('admin', 'PUT', `/crm/projects/${np.id}/variants`, { variants: [{ name: '2BHK' }] })).status, 400, 'a variant with units cannot be removed');
  ok(await api('admin', 'PUT', '/assistant/ai-settings', { enabled: false }));
});

test('site visit QR: visitor checks in → lead + arrived visit + alert; same person again is not doubled; bad token refused', async () => {
  const q = ok(await api('admin', 'POST', `/crm/projects/${S.p.id}/visit-qr`, {})); const t = new URL(q.url, 'http://x').searchParams.get('t');
  assert.equal((await api(null, 'GET', `/public/visit/${S.p.id}?t=wrong`)).status, 404);
  assert.equal(ok(await api(null, 'GET', `/public/visit/${S.p.id}?t=${t}`)).name, S.p.name);
  const ph = `96${String(Date.now()).slice(-8)}`;
  ok(await api(null, 'POST', `/public/visit/${S.p.id}`, { t, name: 'QR Visitor', phone: ph, people: 3 }));
  assert.equal(ok(await api(null, 'POST', `/public/visit/${S.p.id}`, { t, name: 'QR Visitor', phone: ph })).again, true);
  const lead = (await sql(`SELECT id FROM crm_leads WHERE phone=$1`, [ph]))[0]; assert.ok(lead);
  const v = (await sql('SELECT checkin_at, remark FROM crm_visits WHERE lead_id=$1', [lead.id])); assert.equal(v.length, 1); assert.ok(v[0].checkin_at); assert.match(v[0].remark, /3 people/);
});

test('two-step login with an authenticator app; Tally export; Shree business numbers; daily jobs', async () => {
  const s = ok(await api('hr', 'POST', '/auth/2fa/setup')); assert.match(s.otpauth, /^otpauth:\/\/totp\//);
  assert.equal((await api('hr', 'POST', '/auth/2fa/enable', { code: '000000' })).status, 400);
  ok(await api('hr', 'POST', '/auth/2fa/enable', { code: totp(s.secret) }));
  const noCode = await api(null, 'POST', '/auth/login', { email: 'hr@shreedeshik.demo', password: PW }); assert.equal(noCode.status, 401); assert.match(noCode.body.message, /authenticator/);
  T.hr = ok(await api(null, 'POST', '/auth/login', { email: 'hr@shreedeshik.demo', password: PW, otp: totp(s.secret) })).token;
  ok(await api('admin', 'POST', `/users/${(await sql(`SELECT id FROM users WHERE email='hr@shreedeshik.demo'`))[0].id}/2fa/reset`));
  ok(await api(null, 'POST', '/auth/login', { email: 'hr@shreedeshik.demo', password: PW }), 'after reset the code is not asked');
  const x = await fetch(API + `/accounts/export-tally?from=${addDays(today, -60)}&to=${today}`, { headers: { Authorization: `Bearer ${T.admin}` } }); const xml = await x.text();
  assert.equal(x.status, 200); assert.match(xml, /<ENVELOPE>/); assert.match(xml, /<LEDGER NAME="Bank account"/); assert.match(xml, /<VOUCHER VCHTYPE=/);
  const a = ok(await api('admin', 'POST', '/assistant/ask', { text: 'is mahine kitni booking aur vasooli hui batao', lang: 'hi' })); assert.equal(a.intent, 'business'); assert.match(a.reply, /Booking/);
  const sm = ok(await api('admin', 'POST', '/admin/jobs/owner_summary')); assert.ok('bookings' in sm && 'present' in sm);
  ok(await api('admin', 'POST', '/admin/jobs/material_reorder')); ok(await api('admin', 'POST', '/admin/jobs/buyer_photos'));
  assert.equal((await api('ravi', 'POST', '/admin/jobs/owner_summary')).status, 403);
  const bk = ok(await api('admin', 'GET', '/admin/backups')); assert.ok('available' in bk);
});
