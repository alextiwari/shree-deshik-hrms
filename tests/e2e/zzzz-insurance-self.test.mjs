// Employee insurance self-service: completeness, policy with TPA helpline, hospital guide, correction request to HR, HR incomplete list + reminders.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://hrms:hrms@127.0.0.1:54329/hrms' });
const sql = async (q, p = []) => (await db.query(q, p)).rows;
const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  let payload; if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };

before(async () => {
  await db.connect();
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', hr: 'hr@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
});
after(async () => { await db.end(); });

test('insurance self-service: completeness, e-card data, hospital guide, correction to HR, HR reminders', async () => {
  const ravi = (await sql(`SELECT e.id FROM employees e JOIN users u ON u.employee_id=e.id WHERE u.email='ravi@shreedeshik.demo'`))[0].id;

  // completeness
  const c1 = ok(await api('ravi', 'GET', '/me/profile-completeness'));
  assert.ok(c1.percent >= 0 && c1.percent <= 100); assert.equal(c1.items.length, 9);
  assert.ok(c1.items.every(i => i.hi && i.en && ['done', 'pending', 'missing'].includes(i.status)));
  const famBefore = c1.items.find(i => i.key === 'family').status;
  await sql('DELETE FROM employee_family WHERE employee_id=$1', [ravi]);
  assert.equal(ok(await api('ravi', 'GET', '/me/profile-completeness')).items.find(i => i.key === 'family').status, 'missing');
  ok(await api('ravi', 'POST', '/me/family', { name: 'Test Spouse', relation: 'Wife', date_of_birth: '1994-03-02' }));
  const c2 = ok(await api('ravi', 'GET', '/me/profile-completeness'));
  assert.equal(c2.items.find(i => i.key === 'family').status, 'done'); assert.ok(famBefore);

  // HR adds a policy with TPA helpline; the employee sees it (e-card data)
  const pno = 'TESTSELF' + Date.now().toString().slice(-6);
  ok(await api('hr', 'POST', `/employees/${ravi}/insurance`, { insurer: 'Care Health Insurance', policy_no: pno, start_date: '2026-04-01', end_date: '2027-03-31', sum_insured: '₹5,00,000', tpa_name: 'Test TPA', tpa_phone: '1800-102-4488', insurer_contact_phone: '1800-102-6655', members: [{ name: 'Test Spouse', relation: 'Wife' }] }));
  const mine = ok(await api('ravi', 'GET', '/me/family-insurance'));
  const pol = mine.policies.find(p => p.policy_no === pno);
  assert.ok(pol, 'employee sees own policy'); assert.equal(pol.tpa_name, 'Test TPA'); assert.equal(pol.tpa_phone, '1800-102-4488'); assert.equal(pol.members.length, 1);

  // hospital guide: every employee can read, only HR/Admin can change
  const g = ok(await api('ravi', 'GET', '/insurance/guide'));
  assert.ok(g.steps_hi.length >= 4 && g.steps_en.length >= 4);
  assert.equal((await api('ravi', 'PUT', '/insurance/guide', { hr_phone: '9800000002' })).status, 403);
  assert.equal((await api('hr', 'PUT', '/insurance/guide', { hr_phone: '12' })).status, 400);
  const g2 = ok(await api('hr', 'PUT', '/insurance/guide', { hr_name: 'HR desk', hr_phone: '9800000002' }));
  assert.equal(g2.hr_phone, '9800000002'); assert.ok(g2.steps_hi.length >= 4, 'steps kept');

  // correction request → HR desk + notification; cannot point at another employee's policy
  const other = (await sql(`SELECT id FROM insurance_policies WHERE employee_id<>$1 LIMIT 1`, [ravi]))[0];
  if (other) assert.equal((await api('ravi', 'POST', '/me/insurance/correction', { policy_id: other.id, message: 'x' })).status, 400);
  assert.equal((await api('ravi', 'POST', '/me/insurance/correction', { message: '   ' })).status, 400);
  const cr = ok(await api('ravi', 'POST', '/me/insurance/correction', { policy_id: pol.id, message: 'Meri beti ka naam policy me nahi hai' }));
  assert.equal(cr.status, 'open');
  assert.ok(ok(await api('ravi', 'GET', '/me/insurance/corrections')).some(x => x.id === cr.id));
  const desk = ok(await api('hr', 'GET', '/complaints'));
  assert.ok(desk.some(x => x.id === cr.id && x.category === 'insurance'), 'HR desk shows the insurance correction');
  const hrUser = (await sql(`SELECT id FROM users WHERE email='hr@shreedeshik.demo'`))[0].id;
  assert.ok((await sql(`SELECT 1 FROM notifications WHERE user_id=$1 AND category='insurance' AND title LIKE '%सुधार%'`, [hrUser])).length, 'HR notified');

  // HR: incomplete profiles + reminders
  await sql(`UPDATE employees SET address=NULL WHERE id=$1`, [ravi]);
  assert.equal((await api('ravi', 'GET', '/insurance/incomplete')).status, 403);
  const inc = ok(await api('hr', 'GET', '/insurance/incomplete'));
  const me = inc.find(r => r.id === ravi); assert.ok(me && me.percent < 100 && me.missing.includes('address'));
  assert.ok(inc.every((r, i) => i === 0 || inc[i - 1].percent <= r.percent), 'lowest first');
  const rem = ok(await api('hr', 'POST', '/insurance/incomplete/remind', { employee_ids: [ravi] }));
  assert.equal(rem.sent, 1);
  const raviUser = (await sql(`SELECT id FROM users WHERE email='ravi@shreedeshik.demo'`))[0].id;
  assert.ok((await sql(`SELECT 1 FROM notifications WHERE user_id=$1 AND category='profile'`, [raviUser])).length, 'employee reminded');
});

test('insurance register: add for any employee, edit, fix wrong employee (PDF follows), members, duplicates, permissions', async () => {
  const [a, b] = (await sql(`SELECT e.id FROM employees e WHERE e.status='active' ORDER BY e.id LIMIT 2`)).map(r => r.id);
  const pno = 'REG' + Date.now().toString().slice(-7);
  ok(await api('hr', 'POST', `/employees/${a}/insurance`, { insurer: 'Care Health Insurance', policy_no: pno, start_date: '2026-09-04', end_date: '2027-09-03', premium: 13131, members: [{ name: 'Wrong Person', relation: 'Self' }] }));
  const conflict = await api('hr', 'POST', `/employees/${b}/insurance`, { policy_no: pno });
  assert.equal(conflict.status, 409, 'same policy number on another employee is not silently moved'); assert.match(conflict.body.message, /Edit → Employee/);
  const pol = ok(await api('hr', 'GET', '/insurance')).find(p => p.policy_no === pno);
  // PDF on the wrong employee
  const fd = new FormData(); fd.append('file', new Blob([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')], { type: 'application/pdf' }), 'policy.pdf');
  const up = await fetch(`${API}/insurance/${pol.id}/file`, { method: 'POST', headers: { Authorization: `Bearer ${T.hr}` }, body: fd }); assert.equal(up.status, 201);
  assert.equal((await api('ravi', 'PATCH', `/insurance/${pol.id}`, { employee_id: b })).status, 403, 'employee cannot edit policies');
  const mv = ok(await api('hr', 'PATCH', `/insurance/${pol.id}`, { employee_id: b, move_reason: 'Put on the wrong employee by mistake', plan: 'Ultimate Care', tpa_phone: '1800 102 4488', members: [{ name: 'right person', relation: 'self', date_of_birth: '1990-05-15' }, { name: 'Spouse Name', relation: 'Wife' }] }));
  assert.equal(mv.moved, true);
  const after = ok(await api('hr', 'GET', '/insurance')).find(p => p.id === pol.id);
  assert.equal(after.employee_id, b); assert.equal(after.plan, 'Ultimate Care'); assert.equal(after.tpa_phone, '1800 102 4488'); assert.equal(after.members, 2); assert.equal(after.covered_members[0].name, 'Right Person');
  const f = (await sql('SELECT owner_employee_id FROM files WHERE id=$1', [after.file_id]))[0]; assert.equal(f.owner_employee_id, b, 'PDF follows the policy');
  assert.equal((await sql(`SELECT employee_id FROM employee_documents WHERE doc_type=$1`, [`Health insurance policy ${pno}`]))[0].employee_id, b, 'document entry follows');
  assert.ok((await sql(`SELECT 1 FROM audit_logs WHERE entity='insurance_policies' AND entity_id=$1 AND action='move'`, [String(pol.id)])).length, 'move is audited');
  // duplicate number / bad dates
  const other = ok(await api('hr', 'GET', '/insurance')).find(p => p.id !== pol.id);
  if (other) assert.equal((await api('hr', 'PATCH', `/insurance/${pol.id}`, { policy_no: other.policy_no })).status, 409);
  assert.equal((await api('hr', 'PATCH', `/insurance/${pol.id}`, { start_date: '2027-01-01', end_date: '2026-01-01' })).status, 400);
  ok(await api('hr', 'PATCH', `/insurance/${pol.id}`, { premium_status: 'paid', premium_paid_at: '2026-12-01' }));
  assert.equal(ok(await api('hr', 'GET', '/insurance')).find(p => p.id === pol.id).premium_status, 'paid');
  ok(await api('hr', 'DELETE', `/insurance/${pol.id}`)); assert.ok(!ok(await api('hr', 'GET', '/insurance')).some(p => p.id === pol.id));
});
