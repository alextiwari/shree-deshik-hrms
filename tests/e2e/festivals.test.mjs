// Festival calendar: seeded years, season (Christmas / Diwali …), Shree answers "Diwali kab hai", admin-only changes.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD; const T = {};
const login = async k => { const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${k}@shreedeshik.demo`, password: PW }) }); T[k] = (await r.json()).token; };
async function api(who, method, path, body, again = true) {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${T[who]}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && again) { await new Promise(z => setTimeout(z, 1200)); await login(who); return api(who, method, path, body, false); }
  return { status: r.status, body: await r.json().catch(() => null) };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
before(async () => { for (const k of ['admin', 'ravi']) await login(k); });

test('festivals: calendar 2026–2029, festive season, Shree answers, only admins change', async () => {
  const years = ok(await api('ravi', 'GET', '/festivals/years')); for (const y of [2026, 2027, 2028, 2029]) assert.ok(years.includes(y));
  const y26 = ok(await api('ravi', 'GET', '/festivals?year=2026'));
  assert.equal(y26.find(f => f.name === 'Diwali').fest_date, '2026-11-08'); assert.equal(y26.find(f => f.name === 'Christmas').fest_date, '2026-12-25');
  assert.ok(y26.find(f => f.name === 'Eid ul-Fitr').tentative, 'moon-based dates are marked');
  const xmas = ok(await api('ravi', 'GET', '/festivals/today?date=2026-12-24')); assert.equal(xmas.season.theme, 'christmas'); assert.ok(xmas.upcoming.some(f => f.name === 'Christmas'));
  assert.equal(ok(await api('ravi', 'GET', '/festivals/today?date=2026-11-08')).season.theme, 'diwali');
  assert.equal(ok(await api('ravi', 'GET', '/festivals/today?date=2027-01-14')).season.theme, 'uttarayan');
  assert.equal(ok(await api('ravi', 'GET', '/festivals/today?date=2026-12-31')).season.theme, 'newyear');
  assert.equal(ok(await api('ravi', 'GET', '/festivals/today?date=2027-01-01')).season.theme, 'newyear');
  for (const d of ['2026-12-20', '2026-12-26', '2026-12-29', '2027-01-02']) assert.equal(ok(await api('ravi', 'GET', `/festivals/today?date=${d}`)).season, null, `no festive look on ${d}`);
  // Shree
  let r = ok(await api('ravi', 'POST', '/assistant/ask', { text: 'Diwali kab hai', lang: 'hi' })); assert.equal(r.intent, 'festival'); assert.match(r.reply, /दीवाली/);
  r = ok(await api('ravi', 'POST', '/assistant/ask', { text: 'aane wale tyohar batao', lang: 'hi' })); assert.equal(r.intent, 'festival'); assert.match(r.reply, /आने वाले त्योहार/);
  r = ok(await api('ravi', 'POST', '/assistant/ask', { text: 'When is Holi?', lang: 'en' })); assert.equal(r.intent, 'festival'); assert.match(r.reply, /Holi is on/);
  r = ok(await api('ravi', 'POST', '/assistant/ask', { text: 'Holiday ki list dikhao', lang: 'hi' })); assert.notEqual(r.reply.includes('Holi is'), true, '"holiday" is not Holi');
  // changes: admin only, hide instead of delete
  assert.equal((await api('ravi', 'POST', '/festivals', { fest_date: '2027-12-01', name: 'Test fest' })).status, 403);
  const f = ok(await api('admin', 'POST', '/festivals', { fest_date: '2027-12-01', name: 'Company Foundation Day', kind: 'other', emoji: '🏗️' }));
  ok(await api('admin', 'PUT', `/festivals/${f.id}`, { name_hi: 'स्थापना दिवस' }));
  ok(await api('admin', 'DELETE', `/festivals/${f.id}`));
  assert.ok(!ok(await api('ravi', 'GET', '/festivals?year=2027')).some(x => x.id === f.id), 'hidden');
});

test('festival message: right words, nothing on eves, solemn or unconfirmed days', async () => {
  const { festivalMessage: m } = (await import('../../backend/dist/modules/festivals.js')).default;
  const f = (name, x = {}) => [{ name, name_hi: null, emoji: '🎉', theme: null, tentative: false, ...x }];
  assert.match(m(f("New Year's Day", { theme: 'newyear' }), 'en').body, /Happy New Year!/); assert.match(m(f('Dhanteras', { theme: 'diwali' }), 'en').body, /Happy Dhanteras/);
  for (const x of [f('Good Friday'), f("New Year's Eve", { theme: 'newyear' }), f('Muharram (Ashura)'), f('Eid ul-Fitr', { theme: 'eid', tentative: true }), []]) assert.equal(m(x, 'en'), null);
  assert.equal(ok(await api('ravi', 'GET', '/festivals/today?date=2027-03-26')).season, null, 'no "Happy" on Good Friday');
});
