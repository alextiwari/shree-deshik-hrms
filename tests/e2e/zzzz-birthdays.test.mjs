// Issue #40 — birthday calendar (no birth year), today's card for everyone, settings for alerts / announcement, photo visible on the day.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const ids = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', anjali: 'anjali@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  for (const e of ok(await api('admin', 'GET', '/employees'))) ids[e.first_name.toLowerCase()] = e.id;
  ok(await api('admin', 'PATCH', `/employees/${ids.anjali}`, { date_of_birth: `1995-${today.slice(5)}` }));
  ok(await api('admin', 'PATCH', `/employees/${ids.ravi}`, { date_of_birth: '1990-01-15' }));
});

test('HR calendar: today and upcoming, never the birth year', async () => {
  const d = ok(await api('hr', 'GET', '/birthdays'));
  const a = d.today_list.find(x => x.id === ids.anjali); assert.ok(a, 'Anjali today'); assert.equal(a.days_left, 0); assert.equal(a.day, today.slice(5));
  assert.ok(d.upcoming.some(x => x.id === ids.anjali));
  assert.ok(!JSON.stringify(d).includes('1995-'), 'birth year is not sent');
  const jan = ok(await api('hr', 'GET', '/birthdays?month=2027-01')); assert.ok(jan.in_month.some(x => x.id === ids.ravi && x.day === '01-15'));
  assert.equal((await api('hr', 'GET', '/birthdays?month=2027-13')).status, 400);
  assert.equal((await api('ravi', 'GET', '/birthdays')).status, 403, 'employees do not get the whole calendar');
});

test("today's card: everyone sees it when announcements are on; own card always", async () => {
  const r = ok(await api('ravi', 'GET', '/birthdays/today')); const a = r.list.find(x => x.id === ids.anjali); assert.ok(a); assert.equal(a.me, false);
  assert.ok(!('dob' in a) && !('day' in a));
  assert.equal(ok(await api('anjali', 'GET', '/birthdays/today')).list.find(x => x.id === ids.anjali).me, true);

  assert.equal((await api('ravi', 'PUT', '/settings/birthdays', { announce: false })).status, 400, 'employee cannot change');
  assert.equal((await api('hr', 'PUT', '/settings/birthdays', { notify_roles: ['nope'] })).status, 400, 'unknown role');
  const s = ok(await api('hr', 'PUT', '/settings/birthdays', { announce: false, notify_roles: ['hr_manager'] })); assert.deepEqual(s, { announce: false, notify_roles: ['hr_manager'] });
  assert.equal(ok(await api('ravi', 'GET', '/birthdays/today')).list.length, 0, 'announcement off → others hidden');
  assert.equal(ok(await api('anjali', 'GET', '/birthdays/today')).list.length, 1, 'own card still shown');
  const g = ok(await api('hr', 'GET', '/settings/birthdays')); assert.ok(g.roles.some(x => x.key === 'hr_manager'));
  ok(await api('admin', 'PUT', '/settings/birthdays', { announce: true, notify_roles: ['super_admin', 'admin', 'founder', 'director', 'hr_manager', 'accountant'] }));
});

test('day-before alert goes only to the chosen roles', async () => {
  ok(await api('admin', 'PUT', '/settings/birthdays', { notify_roles: ['hr_manager'] }));
  const yday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const tom = async who => ok(await api(who, 'GET', '/me/notifications')).filter(n => /Anjali/.test(n.body) && /कल|Tomorrow/.test(n.body)).length;
  const before = await tom('admin');
  const r = ok(await api('admin', 'POST', '/jobs/birthdays/run', { date: yday })); assert.ok(r.tomorrow >= 1);
  assert.ok(ok(await api('hr', 'GET', '/me/notifications')).some(n => /Anjali/.test(n.body) && /कल|Tomorrow/.test(n.body)), 'HR told');
  assert.equal(await tom('admin'), before, 'admin not in the list → not told');
  ok(await api('admin', 'PUT', '/settings/birthdays', { notify_roles: ['super_admin', 'admin', 'founder', 'director', 'hr_manager', 'accountant'] }));
});
