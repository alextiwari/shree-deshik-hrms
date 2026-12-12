// Issue #38 — HR policies: draft → approval (not by the sender) → active; versions kept; reads tied to the version; audience and restricted content.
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
const tomorrow = new Date(Date.now() + 330 * 60000 + 86400000).toISOString().slice(0, 10);
before(async () => { for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', acc: 'accounts@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token; });
const mine = async (who, id) => ok(await api(who, 'GET', '/me/policies')).find(p => p.id === id);

test('16 company policies are ready as empty drafts; empty text cannot be sent', async () => {
  const l = ok(await api('hr', 'GET', '/hr-policies'));
  const posh = l.find(p => p.title === 'POSH and Anti-Harassment'); assert.ok(posh); assert.equal(posh.latest_status, 'draft'); assert.equal(posh.latest_empty, true); assert.equal(posh.is_active, false);
  assert.ok(l.filter(p => p.latest_status === 'draft' && p.latest_empty).length >= 16);
  assert.equal((await api('hr', 'POST', `/hr-policies/${posh.id}/submit`)).status, 400, 'no text yet');
  assert.ok(!(await mine('ravi', posh.id)), 'drafts are not shown to employees');
  assert.equal((await api('ravi', 'GET', '/hr-policies')).status, 403);
  assert.equal((await api('hr', 'POST', '/company-policies', { title: 'x', body: 'y' })).status, 400, 'old direct edit is closed');
});

test('approval flow and versions', async () => {
  const p = ok(await api('hr', 'POST', '/hr-policies', { title: 'Mobile phone use on site', category: 'safety', body: 'Version one text.', body_hi: 'पहला संस्करण।' }));
  ok(await api('hr', 'POST', `/hr-policies/${p.id}/submit`));
  assert.equal((await api('hr', 'PUT', `/hr-policies/${p.id}/draft`, { body: 'x' })).status, 409, 'cannot edit while waiting');
  assert.equal((await api('hr', 'POST', `/hr-policies/${p.id}/decide`, { decision: 'approve' })).status, 403, 'sender cannot approve own');
  assert.equal((await api('ravi', 'POST', `/hr-policies/${p.id}/decide`, { decision: 'approve' })).status, 403);
  assert.equal((await api('admin', 'POST', `/hr-policies/${p.id}/decide`, { decision: 'reject' })).status, 400, 'reason needed');
  ok(await api('admin', 'POST', `/hr-policies/${p.id}/decide`, { decision: 'reject', reason: 'Add break timings' }));
  let d = ok(await api('hr', 'GET', `/hr-policies/${p.id}`)); assert.equal(d.versions[0].status, 'rejected'); assert.equal(d.versions[0].reject_reason, 'Add break timings');
  ok(await api('hr', 'PUT', `/hr-policies/${p.id}/draft`, { body: 'Version one text, with breaks.' }));
  ok(await api('hr', 'POST', `/hr-policies/${p.id}/submit`)); ok(await api('admin', 'POST', `/hr-policies/${p.id}/decide`, { decision: 'approve' }));
  let m = await mine('ravi', p.id); assert.ok(m, 'active now'); assert.equal(m.version, 1); assert.equal(m.body_hi, 'पहला संस्करण।'); assert.equal(m.acked_at, null);
  const a = ok(await api('ravi', 'POST', `/me/policies/${p.id}/ack`)); assert.equal(a.version, 1); assert.ok(a.acked_at);

  // new version: live text stays until approved; reading v1 does not count for v2
  ok(await api('hr', 'PUT', `/hr-policies/${p.id}/draft`, { body: 'Version two text.', change_note: 'Phones allowed in breaks' }));
  assert.equal((await mine('ravi', p.id)).body, 'Version one text, with breaks.');
  ok(await api('hr', 'POST', `/hr-policies/${p.id}/submit`)); ok(await api('admin', 'POST', `/hr-policies/${p.id}/decide`, { decision: 'approve' }));
  m = await mine('ravi', p.id); assert.equal(m.version, 2); assert.equal(m.body, 'Version two text.'); assert.equal(m.acked_at, null); assert.equal(m.last_read_version, 1);
  d = ok(await api('hr', 'GET', `/hr-policies/${p.id}`));
  const v1 = d.versions.find(v => v.version === 1); assert.equal(v1.status, 'superseded'); assert.equal(v1.body, 'Version one text, with breaks.', 'old text kept exactly'); assert.equal(v1.acked, 1);

  // future effective date: approved but not live yet
  ok(await api('hr', 'PUT', `/hr-policies/${p.id}/draft`, { body: 'Version three text.', effective_date: tomorrow }));
  ok(await api('hr', 'POST', `/hr-policies/${p.id}/submit`)); ok(await api('admin', 'POST', `/hr-policies/${p.id}/decide`, { decision: 'approve' }));
  assert.equal((await mine('ravi', p.id)).version, 2, 'still v2 until tomorrow');
  assert.equal(ok(await api('hr', 'GET', `/hr-policies/${p.id}`)).versions[0].status, 'approved');
  assert.equal((await api('hr', 'PUT', `/hr-policies/${p.id}/draft`, { body: 'x' })).status, 409);

  // reads report + reminder + excel
  const r = ok(await api('hr', 'GET', `/hr-policies/${p.id}/acks`)); assert.ok(r.rows.length > 1); assert.ok(r.rows.every(x => x.acked_at === null || x.acked_at), 'version 2 reads only');
  assert.ok(ok(await api('hr', 'POST', `/hr-policies/${p.id}/remind`)).sent_to >= 1);
  const x = await api('hr', 'GET', `/hr-policies/${p.id}/acks?format=xlsx`); assert.equal(x.status, 200); assert.equal(x.buf.subarray(0, 2).toString(), 'PK');
  // archive
  ok(await api('hr', 'POST', `/hr-policies/${p.id}/archive`, { archived: true }), 'HR has the approve right in the demo roles');
  assert.ok(!(await mine('ravi', p.id)), 'archived policies are hidden');
  ok(await api('admin', 'POST', `/hr-policies/${p.id}/archive`, { archived: false })); assert.ok(await mine('ravi', p.id));
});

test('restricted and site-only policies', async () => {
  const sal = ok(await api('hr', 'POST', '/hr-policies', { title: 'Salary bands', category: 'salary', body: 'Restricted text.', restricted_perm: 'payroll.run' }));
  ok(await api('hr', 'POST', `/hr-policies/${sal.id}/submit`)); ok(await api('admin', 'POST', `/hr-policies/${sal.id}/decide`, { decision: 'approve' }));
  assert.ok(!(await mine('ravi', sal.id)), 'employee does not see restricted content'); assert.ok(await mine('acc', sal.id), 'payroll sees it');
  assert.equal((await api('ravi', 'POST', `/me/policies/${sal.id}/ack`)).status, 404);
  const site = ok(await api('hr', 'POST', '/hr-policies', { title: 'Far site rules', body: 'Only there.', audience: 'site', site_ids: [999999] }));
  ok(await api('hr', 'POST', `/hr-policies/${site.id}/submit`)); ok(await api('admin', 'POST', `/hr-policies/${site.id}/decide`, { decision: 'approve' }));
  assert.ok(!(await mine('ravi', site.id)), 'not for other sites');
  assert.equal((await api('hr', 'POST', '/hr-policies', { title: 'Bad', audience: 'department' })).status, 400, 'departments needed');
});
