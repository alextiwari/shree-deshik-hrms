// Old ideas batch C — #12 quotation PDF + WhatsApp share link (+ demand letter), #14 shift roster.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const buf = Buffer.from(await r.arrayBuffer()); let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: r.status, body: json, buf };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const day = n => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);
const login = async who => { T[who] = ok(await api(null, 'POST', '/auth/login', { email: `${who}@shreedeshik.demo`, password: PW })).token; };
before(async () => { for (const k of ['admin', 'hr', 'ravi', 'sunita', 'deepak']) await login(k); });

test('#12 quotation: price + charges, discount only for managers, PDF and a time-limited public link', async () => {
  const projects = ok(await api('admin', 'GET', '/crm/projects')); let unit, booked;
  for (const p of projects) { const us = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`)); unit ??= us.find(u => u.status === 'available' && Number(u.rate) > 0); booked ??= us.find(u => ['booked', 'sold'].includes(u.status)); }
  if (!unit) { const P = ok(await api('admin', 'GET', '/crm/all-projects'))[0]; ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true }));
    ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { from: 71, to: 72, floors: 1, config: '2BHK', area_sqft: 800, rate: 3000000, facing: 'East' }));
    unit = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)).find(u => u.status === 'available' && Number(u.rate) > 0); }
  assert.ok(unit, 'an available unit with a price');
  const q = ok(await api('admin', 'POST', '/crm/quotations', { unit_id: unit.id, customer_name: 'Test Buyer', phone: '9876543210', discount: 1000, valid_days: 10 }));
  assert.match(q.quote_no, /^QT-\d{6}-\d{4}$/); assert.ok(q.total >= Number(unit.rate) - 1000);
  const charges = typeof q.charges === 'string' ? JSON.parse(q.charges) : q.charges; assert.equal(Math.round((Number(unit.rate) - 1000 + charges.reduce((a, c) => a + c.amount, 0)) * 100) / 100, q.total);
  const pdf = await api('admin', 'GET', `/crm/quotations/${q.id}.pdf`); assert.equal(pdf.status, 200); assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-');
  const sh = ok(await api('admin', 'POST', `/crm/quotations/${q.id}/share`)); assert.match(sh.path, /^\/api\/share\/[\w-]{20,}$/); assert.match(sh.text, /QT-/);
  const pub = await fetch(API.replace(/\/api$/, '') + sh.path); assert.equal(pub.status, 200); assert.equal(Buffer.from(await pub.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await fetch(API + '/share/' + 'x'.repeat(32))).status, 404, 'unknown link');
  if (booked) assert.equal((await api('admin', 'POST', '/crm/quotations', { unit_id: booked.id, customer_name: 'X' })).status, 409, 'only available units');
  const me = ok(await api('ravi', 'GET', '/auth/me')); ok(await api('admin', 'PUT', `/users/${me.user_id}/extra-roles`, { role_keys: ['sales_executive'] })); await login('ravi');
  try {
    assert.equal((await api('ravi', 'POST', '/crm/quotations', { unit_id: unit.id, customer_name: 'Y', discount: 500 })).status, 403, 'no discount for a sales executive');
    const q2 = ok(await api('ravi', 'POST', '/crm/quotations', { unit_id: unit.id, customer_name: 'Y' }));
    const mine = ok(await api('ravi', 'GET', '/crm/quotations')); assert.ok(mine.every(x => x.id === q2.id || x.created_by_email === me.email)); assert.ok(!mine.some(x => x.id === q.id), 'sees only own quotations');
    assert.equal((await api('ravi', 'GET', `/crm/quotations/${q.id}.pdf`)).status, 403);
  } finally { ok(await api('admin', 'PUT', `/users/${me.user_id}/extra-roles`, { role_keys: [] })); await login('ravi'); }
  assert.equal((await api('deepak', 'POST', '/crm/quotations', { unit_id: unit.id, customer_name: 'Z' })).status, 403);
});

test('#12 demand letter share link works when something is due', async () => {
  const bks = ok(await api('admin', 'GET', '/crm/bookings-dashboard')); const list = bks.rows ?? bks.bookings ?? bks;
  const due = (Array.isArray(list) ? list : []).find(b => Number(b.due_now) > 0);
  if (!due) return;
  const sh = ok(await api('admin', 'POST', `/crm/bookings/${due.id}/demand-share`));
  const pub = await fetch(API.replace(/\/api$/, '') + sh.path); assert.equal(pub.status, 200);
});

test('#14 roster: off day / other shift for a day, bulk, employee sees it, attendance uses it, team-only', async () => {
  const sid = ok(await api('sunita', 'GET', '/auth/me')).employee.id;
  // d1 must be a normal working day (a holiday would show as "holiday", not as the roster off day): skip Sundays and holidays
  const yr = Number(day(0).slice(0, 4)), hol = new Set(); for (const y of [yr, yr + 1]) for (const h of ok(await api('sunita', 'GET', `/me/holidays?year=${y}`))) hol.add(String(h.holiday_date).slice(0, 10));
  let n1 = 2; while (n1 < 5 && (new Date(day(n1) + 'T00:00:00Z').getUTCDay() === 0 || hol.has(day(n1)))) n1++; const d1 = day(n1), d2 = day(n1 + 1);
  const r = ok(await api('hr', 'GET', `/roster?from=${day(0)}&to=${day(6)}`)); assert.ok(r.employees.some(e => e.id === sid)); assert.ok(r.shifts.length > 0);
  ok(await api('hr', 'PUT', '/roster', { entries: [{ employee_id: sid, work_date: d1, is_off: true, note: 'Comp off' }, { employee_id: sid, work_date: d2, shift_id: r.shifts[0].id }] }));
  const mine = ok(await api('sunita', 'GET', '/me/roster?days=7'));
  const a = mine.find(x => x.date === d1), b = mine.find(x => x.date === d2); assert.equal(a.off, true); assert.equal(a.changed, true); assert.equal(b.off, false); assert.equal(b.shift, r.shifts[0].name);
  const mon = ok(await api('hr', 'GET', `/attendance/monthly?period=${d1.slice(0, 7)}&employee_id=${sid}`)); const md = mon.days.find(x => String(x.date).slice(0, 10) === d1);
  if (md) assert.equal(md.status, 'weekly_off', 'roster off day counts as an off day');
  const sch = ok(await api('sunita', 'GET', '/me/attendance/schedule?days=4')).days.find(x => x.date === d1); if (sch) assert.equal(sch.working, false);
  assert.equal((await api('ravi', 'PUT', '/roster', { entries: [{ employee_id: sid, work_date: d1, is_off: false, shift_id: r.shifts[0].id }] })).status, 403, 'not his team');
  assert.equal((await api('hr', 'PUT', '/roster', { entries: [{ employee_id: sid, work_date: d1 }] })).status, 400, 'choose something');
  const did = ok(await api('deepak', 'GET', '/auth/me')).employee.id;
  const bk = ok(await api('hr', 'POST', '/roster/bulk', { employee_ids: [sid, did], from: day(7), to: day(13), weekdays: [0], is_off: true })); assert.equal(bk.saved, 2);
  ok(await api('hr', 'PUT', '/roster', { entries: [{ employee_id: sid, work_date: d1, clear: true }, { employee_id: sid, work_date: d2, clear: true }] }));
  assert.equal(ok(await api('sunita', 'GET', '/me/roster?days=7')).find(x => x.date === d1).changed, false);
  ok(await api('hr', 'POST', '/roster/bulk', { employee_ids: [sid, did], from: day(7), to: day(13), clear: true }));
});
