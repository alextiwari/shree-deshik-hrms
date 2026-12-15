// Project templates (ready-made + saved from a project, create from template, apply without overwriting) and company letter formats.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const stamp = String(Date.now()).slice(-6);
before(async () => { for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', sunita: 'sunita@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token; });

test('templates: create from ready-made, save from project, apply skips existing', async () => {
  const list = ok(await api('admin', 'GET', '/project-templates')); assert.ok(list.some(t => t.key === 'std-row-house' && t.builtin));
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: `Tpl Villa ${stamp}`, template: 'std-row-house' })).project;
  assert.equal(p.crm_type, 'row_house', 'type from template');
  const ch = ok(await api('admin', 'GET', `/crm/projects/${p.id}/charges`)).charges; assert.ok(ch.some(x => x.name === 'Stamp duty' && x.calc === 'formula')); assert.ok(ch.some(x => x.calc === 'slab'));
  assert.ok(ok(await api('admin', 'GET', `/crm/plans?project_id=${p.id}`)).some(x => x.project_id === p.id && x.name === '10:20:70 villa plan'));
  const full = ok(await api('admin', 'GET', `/projects-hub/${p.id}`)); assert.equal(full.project.profile.jantri.basis, 'construction'); assert.ok(full.project.sale_info.amenities.length >= 5); assert.ok(full.doc_categories.includes('Sale deeds'));
  // change a charge, save as template, apply to a second project twice → no duplicates
  ok(await api('admin', 'PUT', `/crm/projects/${p.id}/charges`, { charges: [...ch, { name: 'Club fee', calc: 'fixed', value: 51000, paid_to: 'builder' }] }));
  const t = ok(await api('admin', 'POST', '/project-templates', { project_id: p.id, name: `My villa setup ${stamp}` })); assert.equal(t.summary.charges, ch.length + 1);
  assert.equal((await api('admin', 'POST', '/project-templates', { project_id: p.id, name: `my villa setup ${stamp}` })).status, 400, 'duplicate name');
  const q = ok(await api('admin', 'POST', '/projects-hub', { name: `Tpl Second ${stamp}`, crm_type: 'row_house' })).project;
  const a1 = ok(await api('admin', 'POST', `/projects-hub/${q.id}/apply-template`, { template: `t${t.id}` })); assert.equal(a1.added.charges, ch.length + 1);
  const a2 = ok(await api('admin', 'POST', `/projects-hub/${q.id}/apply-template`, { template: `t${t.id}` })); assert.equal(a2.added.charges, 0); assert.equal(a2.added.plans, 0);
  assert.ok(ok(await api('admin', 'GET', '/project-templates')).find(x => x.id === t.id).used >= 1);
  assert.equal((await api('sunita', 'POST', '/project-templates', { project_id: p.id, name: 'x' })).status, 403);
  ok(await api('admin', 'POST', `/project-templates/${t.id}/remove`)); assert.ok(!ok(await api('admin', 'GET', '/project-templates')).some(x => x.id === t.id));
});

test('letter formats: built-in text, company format, project format wins, placeholders checked', async () => {
  const pr = ok(await api('admin', 'POST', '/projects-hub', { name: `Letter Villa ${stamp}`, crm_type: 'row_house' })).project;
  const b0 = ok(await api('admin', 'GET', `/letter-templates/for?kind=possession&project_id=${pr.id}`)); assert.equal(b0.builtin, true); assert.match(b0.body, /\{possession_date\}/);
  const co = ok(await api('admin', 'POST', '/letter-templates', { kind: 'possession', title: `POSSESSION ${stamp}`, body: 'Dear **{buyer_name}**, unit {unit} handed over on {possession_date}.' }));
  assert.equal(ok(await api('admin', 'GET', `/letter-templates/for?kind=possession&project_id=${pr.id}`)).id, co.id, 'company format');
  const own = ok(await api('admin', 'POST', '/letter-templates', { kind: 'possession', project_id: pr.id, title: 'VILLA POSSESSION', body: 'Villa {unit} for {buyer_name}.' }));
  assert.equal(ok(await api('admin', 'GET', `/letter-templates/for?kind=possession&project_id=${pr.id}`)).id, own.id, 'project format wins');
  assert.equal(ok(await api('admin', 'GET', `/letter-templates/for?kind=possession&project_id=999999`)).id, co.id, 'other projects get the company format');
  assert.equal((await api('admin', 'POST', '/letter-templates', { kind: 'noc', title: 'X', body: 'Hello {password}' })).status, 400, 'unknown placeholder');
  assert.equal((await api('admin', 'POST', '/letter-templates', { kind: 'noc', title: 'X', body: '<script>alert(1)</script>' })).status, 400, 'no scripts');
  assert.equal((await api('admin', 'POST', '/letter-templates', { kind: 'possession', title: `possession ${stamp}`, body: 'dup' })).status, 400, 'duplicate');
  ok(await api('admin', 'PUT', `/letter-templates/${own.id}`, { kind: 'possession', project_id: pr.id, title: 'VILLA POSSESSION', body: 'Changed {unit}' }));
  assert.equal(ok(await api('admin', 'GET', '/letter-templates')).templates.find(x => x.id === own.id).body, 'Changed {unit}');
  assert.equal((await api('sunita', 'POST', '/letter-templates', { kind: 'noc', title: 'Y', body: 'y' })).status, 403);
  ok(await api('admin', 'POST', `/letter-templates/${own.id}/remove`)); ok(await api('admin', 'POST', `/letter-templates/${co.id}/remove`));
  assert.equal(ok(await api('admin', 'GET', `/letter-templates/for?kind=possession&project_id=${pr.id}`)).builtin, true);
});
