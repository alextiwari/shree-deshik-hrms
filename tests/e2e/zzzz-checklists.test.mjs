// Issue #35 — designation-wise daily checklists: templates, automatic runs, Done/Pending/Issue, readings → vehicle log & stock, review, team scope, reports, 7 pm summary.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://hrms:hrms@127.0.0.1:54329/hrms' });
const sql = async (q, p = []) => (await db.query(q, p)).rows;
const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const LOGINS = { admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', site: 'site@shreedeshik.demo', pm: 'pm@shreedeshik.demo', anjali: 'anjali@shreedeshik.demo' };
const S = {};

before(async () => {
  await db.connect();
  for (const [k, email] of Object.entries(LOGINS)) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  const e = (await sql(`SELECT e.* FROM employees e JOIN users u ON u.employee_id=e.id WHERE u.email='ravi@shreedeshik.demo'`))[0]; S.ravi = e;
  // a vehicle driven by Ravi and a pantry material with stock at Ravi's site
  S.vehicle = (await sql(`INSERT INTO vehicles(number, kind, driver_employee_id) VALUES ('GJ15CL0035','car',$1) ON CONFLICT (number) DO UPDATE SET driver_employee_id=EXCLUDED.driver_employee_id RETURNING id`, [e.id]))[0].id;
  S.milk = (await sql(`INSERT INTO materials(name, unit, category) VALUES ('Milk (pantry test)','litre','pantry') ON CONFLICT (name) DO UPDATE SET is_active=true RETURNING id`))[0].id;
  ok(await api('admin', 'POST', '/materials/movements', { kind: 'in', material_id: S.milk, site_id: e.site_id, quantity: 20, rate: 60, supplier: 'Dairy' }), 'stock in');
});
after(async () => { await db.end(); });

test('ready-made templates exist; only Super Admin / Admin / HR edit templates', async () => {
  const t = ok(await api('hr', 'GET', '/checklists/templates'));
  for (const n of ['Driver', 'Receptionist', 'peon', 'Pantry', 'Housekeeping', 'Security']) assert.ok(t.some(x => x.name.toLowerCase().includes(n.toLowerCase())), n);
  const drv = t.find(x => x.name.startsWith('Driver')); assert.ok(drv.items.some(i => i.link === 'vehicle_km_start') && drv.items.some(i => i.link === 'vehicle_fuel_litres'));
  assert.equal(drv.designation_id, null, 'not linked to anyone until Admin chooses a designation');
  assert.equal((await api('pm', 'POST', '/checklists/templates', { name: 'x', items: [{ title: 'a' }] })).status, 403, 'department head cannot edit templates');
  assert.equal((await api('ravi', 'POST', '/checklists/templates', { name: 'x', items: [{ title: 'a' }] })).status, 403);
  assert.equal((await api('admin', 'POST', '/checklists/templates', { name: 'Empty', items: [] })).status, 400, 'needs items');
  assert.equal((await api('admin', 'POST', '/checklists/templates', { name: 'Bad', items: [{ title: 'Km', kind: 'check', link: 'vehicle_km_start' }] })).status, 400, 'vehicle reading must be a number');
});

test('designation template reaches every employee of that designation automatically; Done / Pending / Issue; readings post to vehicle log and stock', async () => {
  const tpl = ok(await api('admin', 'POST', '/checklists/templates', { name: 'Supervisor daily test', designation_id: S.ravi.designation_id, due_time: '00:01', skip_off_days: false, items: [
    { title: 'Site opened & safety talk', kind: 'check' },
    { title: 'Odometer start', kind: 'number', unit: 'km', link: 'vehicle_km_start' },
    { title: 'Odometer end', kind: 'number', unit: 'km', link: 'vehicle_km_end' },
    { title: 'Fuel litres', kind: 'number', unit: 'litre', link: 'vehicle_fuel_litres', required: false },
    { title: 'Milk used', kind: 'number', unit: 'litre', link: 'stock_use', material_id: S.milk },
    { title: 'Notes', kind: 'text', required: false },
  ] }));
  S.tpl = tpl.id;
  const pv = ok(await api('admin', 'GET', `/checklists/templates/${tpl.id}/preview`));
  const same = (await sql(`SELECT id FROM employees WHERE status='active' AND designation_id=$1`, [S.ravi.designation_id])).map(r => r.id).sort();
  assert.deepEqual(pv.employees.map(e => e.id).sort(), same, 'everyone with the designation, nobody else');

  const mine = ok(await api('ravi', 'GET', '/me/checklists'));
  const run = mine.find(r => r.template_id === tpl.id); assert.ok(run, 'run created for today'); assert.equal(run.total, 6);
  S.run = run.id;
  const full = ok(await api('ravi', 'GET', `/checklists/runs/${run.id}`));
  const item = t => full.items.find(i => i.title === t);
  assert.equal((await api('ravi', 'POST', `/me/checklists/${run.id}/submit`)).status, 400, 'cannot submit empty');
  assert.equal((await api('ravi', 'POST', `/me/checklists/${run.id}/items/${item('Notes').id}`, { status: 'issue' })).status, 400, 'issue needs a reason');
  assert.equal((await api('anjali', 'POST', `/me/checklists/${run.id}/items/${item('Notes').id}`, { status: 'done' })).status, 404, 'not someone else\'s checklist');
  assert.equal((await api('anjali', 'GET', `/checklists/runs/${run.id}`)).status, 403);
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${item('Site opened & safety talk').id}`, { status: 'done' }));
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${item('Odometer start').id}`, { status: 'done', value_num: 12000 }));
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${item('Odometer end').id}`, { status: 'done', value_num: 12085 }));
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${item('Fuel litres').id}`, { status: 'done', value_num: 10 }));
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${item('Milk used').id}`, { status: 'done', value_num: 3 }));
  const sub = ok(await api('ravi', 'POST', `/me/checklists/${run.id}/submit`));
  assert.equal(sub.status, 'approved', 'routine checklist with no issue closes by itself'); assert.equal(sub.issues, 0); assert.equal(sub.posted, 2);
  const log = (await sql(`SELECT * FROM vehicle_logs WHERE vehicle_id=$1 AND purpose=$2`, [S.vehicle, `Daily checklist #${run.id}`]))[0];
  assert.ok(log); assert.equal(Number(log.start_km), 12000); assert.equal(Number(log.end_km), 12085); assert.equal(Number(log.fuel_litres), 10);
  const used = (await sql(`SELECT * FROM material_movements WHERE material_id=$1 AND kind='used'`, [S.milk])); assert.equal(used.length, 1); assert.equal(Number(used[0].quantity), 3);
  assert.equal((await api('ravi', 'POST', `/me/checklists/${run.id}/submit`)).status, 400, 'cannot submit twice');
  assert.equal((await api('ravi', 'POST', `/me/checklists/${run.id}/items/${item('Notes').id}`, { status: 'done', value_text: 'x' })).status, 400, 'locked after submit');
});

test('issues and "review required" go to the manager; return with reason; no self-review; team scope', async () => {
  const tpl = ok(await api('hr', 'POST', '/checklists/templates', { name: 'Review needed test', review_required: true, skip_off_days: false, items: [{ title: 'Tyres OK', kind: 'check' }, { title: 'Oil level', kind: 'number', unit: '%', min_value: 30, max_value: 100 }] }));
  ok(await api('hr', 'POST', `/checklists/templates/${tpl.id}/people`, { employee_id: S.ravi.id }));
  const run = ok(await api('ravi', 'GET', '/me/checklists')).find(r => r.template_id === tpl.id); assert.ok(run, 'individual assignment works');
  const it = ok(await api('ravi', 'GET', `/checklists/runs/${run.id}`)).items;
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${it[0].id}`, { status: 'issue', remark: 'Rear tyre cut' }));
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${it[1].id}`, { status: 'done', value_num: 10 }));
  const s = ok(await api('ravi', 'POST', `/me/checklists/${run.id}/submit`));
  assert.equal(s.status, 'submitted'); assert.equal(s.issues, 2, 'reading below the minimum becomes an issue too');
  assert.equal(s.items.find(i => i.title === 'Oil level').status, 'issue');
  const siteUser = (await sql(`SELECT id FROM users WHERE email='site@shreedeshik.demo'`))[0].id;
  assert.ok((await sql(`SELECT 1 FROM notifications WHERE user_id=$1 AND category='checklist' AND ref_id=$2`, [siteUser, run.id])).length, 'reporting manager told');

  // team scope: site manager (Ravi's manager) and department head see Ravi; Anjali (no team) cannot open the board
  const b1 = ok(await api('site', 'GET', '/checklists/board'));
  assert.equal(b1.company_view, false); assert.ok(b1.runs.some(r => r.id === run.id));
  assert.ok(b1.runs.every(r => r.employee_id !== (/* Anjali */ 7)), 'only own team');
  assert.ok(ok(await api('pm', 'GET', '/checklists/board')).runs.some(r => r.id === run.id), 'department head sees the department');
  assert.equal((await api('anjali', 'GET', '/checklists/board')).status, 403);
  const all = ok(await api('admin', 'GET', '/checklists/board')); assert.equal(all.company_view, true); assert.ok(all.departments.length >= 1 && all.totals.total >= 2);

  assert.equal((await api('site', 'POST', `/checklists/runs/${run.id}/review`, { decision: 'return' })).status, 400, 'return needs a reason');
  assert.equal((await api('ravi', 'POST', `/checklists/runs/${run.id}/review`, { decision: 'approve' })).status, 403, 'no self-review');
  assert.equal((await api('anjali', 'POST', `/checklists/runs/${run.id}/review`, { decision: 'approve' })).status, 403, 'not her team');
  const ret = ok(await api('site', 'POST', `/checklists/runs/${run.id}/review`, { decision: 'return', comment: 'Get the tyre fixed and recheck oil' }));
  assert.equal(ret.status, 'returned'); assert.ok(ret.items.every(i => i.status === 'not_started'), 'problem items reopened');
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${it[0].id}`, { status: 'done' }));
  ok(await api('ravi', 'POST', `/me/checklists/${run.id}/items/${it[1].id}`, { status: 'done', value_num: 80 }));
  const s2 = ok(await api('ravi', 'POST', `/me/checklists/${run.id}/submit`)); assert.equal(s2.status, 'submitted', 'review required → still waits'); assert.equal(s2.issues, 0);
  assert.equal(ok(await api('pm', 'POST', `/checklists/runs/${run.id}/review`, { decision: 'approve', comment: 'OK' })).status, 'approved');
});

test('editing a template is a new version and never changes history; schedules; reports; 7 pm summary', async () => {
  const before = ok(await api('ravi', 'GET', `/checklists/runs/${S.run}`));
  ok(await api('admin', 'PUT', `/checklists/templates/${S.tpl}`, { items: [{ title: 'Only one item now' }] }));
  const t = ok(await api('admin', 'GET', '/checklists/templates?all=1')).find(x => x.id === S.tpl);
  assert.equal(t.version, 2); assert.equal(t.items.length, 1);
  assert.deepEqual(ok(await api('ravi', 'GET', `/checklists/runs/${S.run}`)).items.map(i => i.title), before.items.map(i => i.title), 'old run untouched');

  // weekly template on another weekday: not generated today
  const other = (new Date(today + 'T00:00:00Z').getUTCDay() + 3) % 7;
  const wk = ok(await api('admin', 'POST', '/checklists/templates', { name: 'Weekly test', designation_id: S.ravi.designation_id, frequency: 'weekly', weekdays: [other], skip_off_days: false, items: [{ title: 'x' }] }));
  assert.ok(!ok(await api('ravi', 'GET', '/me/checklists')).some(r => r.template_id === wk.id));
  assert.equal((await api('admin', 'POST', '/checklists/templates', { name: 'No days', frequency: 'weekly', items: [{ title: 'x' }] })).status, 400);
  // deactivated / duplicated
  const dup = ok(await api('admin', 'POST', `/checklists/templates/${wk.id}/duplicate`));
  assert.ok(ok(await api('admin', 'GET', '/checklists/templates?all=1')).find(x => x.id === dup.id && !x.is_active && x.name.endsWith('(copy)')));

  const rep = ok(await api('admin', 'GET', `/checklists/report?from=${today}&to=${today}`));
  assert.ok(rep.departments.some(d => d.total > 0)); assert.ok(rep.consumption.some(c => c.title === 'Milk used' && c.qty === 3));
  assert.ok(ok(await api('site', 'GET', `/checklists/report?from=${today}&to=${today}`)).people.every(p => p.id !== 7), 'manager report is team-only');
  const sum = ok(await api('admin', 'POST', '/admin/jobs/owner_summary'));
  assert.ok(sum.checklists && sum.checklists.total >= 2, '7 pm summary counts checklists');
});
