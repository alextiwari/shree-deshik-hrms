// Old ideas batch B — #16 overtime approval, #10 WhatsApp payslips, #22 PF/ESI/PT/TDS, #18 incentives & bonus, #20 F&F statement.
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
const ist = new Date(Date.now() + 330 * 60000); const todayS = ist.toISOString().slice(0, 10); const month = todayS.slice(0, 7);
const later = (() => { const d = new Date(month + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 3); return d.toISOString().slice(0, 7); })();
before(async () => { for (const k of ['admin', 'hr', 'accounts', 'ravi', 'sunita', 'deepak']) T[k] = ok(await api(null, 'POST', '/auth/login', { email: `${k}@shreedeshik.demo`, password: PW })).token; });
const empId = async who => ok(await api(who, 'GET', '/auth/me')).employee.id;

test('#16 overtime: reason → manager/HR approves (part allowed) → employee sees it; own and no-note rules', async () => {
  ok(await api('admin', 'PUT', '/overtime/settings', { needs_approval: true }));
  const sid = await empId('sunita');
  const day = todayS.slice(8) === '01' ? todayS : new Date(ist.getTime() - 86400000).toISOString().slice(0, 10);
  const body = { punch_in_at: `${day}T02:30:00Z`, punch_out_at: `${day}T16:30:00Z`, reason: 'test – long site day', ot_reason: 'Slab casting till late' };
  const m = await api('admin', 'POST', '/attendance/manual', { employee_id: sid, work_date: day, ...body });
  if (m.status >= 300) { const mon = ok(await api('admin', 'GET', `/attendance/monthly?period=${day.slice(0, 7)}&employee_id=${sid}`)); const d = mon.days.find(x => x.date === day); assert.ok(d?.attendance_id, `manual failed ${JSON.stringify(m.body)}`); ok(await api('admin', 'PATCH', `/attendance/${d.attendance_id}`, body)); }
  const list = ok(await api('hr', 'GET', `/overtime?month=${day.slice(0, 7)}&status=all`));
  const row = list.rows.find(r => r.employee_id === sid && String(r.work_date).slice(0, 10) === day); assert.ok(row, 'overtime shows up for approval'); assert.ok(row.overtime_minutes > 60);
  assert.equal((await api('sunita', 'POST', '/overtime/decide', { ids: [row.id], decision: 'approved' })).status, 403, 'not own / not team');
  assert.equal((await api('hr', 'POST', '/overtime/decide', { ids: [row.id], decision: 'rejected' })).status, 400, 'reason needed to reject');
  ok(await api('hr', 'POST', '/overtime/decide', { ids: [row.id], decision: 'approved', minutes: 60, note: 'Only 1 hour planned' }));
  const mine = ok(await api('sunita', 'GET', '/me/overtime')).find(r => r.id === row.id); assert.equal(mine.ot_status, 'approved'); assert.equal(mine.ot_approved_minutes, 60);
  const after = ok(await api('hr', 'GET', `/overtime?month=${day.slice(0, 7)}&status=pending`)); assert.ok(!after.rows.some(r => r.id === row.id));
});

test('#10 + #22: WhatsApp payslip status and PF / ESI / PT / TDS reports from a locked payroll', async () => {
  let run = ok(await api('accounts', 'GET', '/payroll/runs')).find(r => r.status === 'locked');
  if (!run) {
    const r = ok(await api('accounts', 'POST', '/payroll/runs', { period: '2026-09' })); ok(await api('accounts', 'POST', `/payroll/runs/${r.id}/submit`));
    const ap = await api('hr', 'POST', `/payroll/runs/${r.id}/approve`, {}); if (ap.status === 400) ok(await api('hr', 'POST', `/payroll/runs/${r.id}/approve`, { acknowledge_warnings: true })); else ok(ap);
    ok(await api('admin', 'POST', `/payroll/runs/${r.id}/lock`)); run = { id: r.id };
  }
  assert.equal((await api('ravi', 'GET', `/payroll/runs/${run.id}/whatsapp`)).status, 403);
  const wa = ok(await api('accounts', 'GET', `/payroll/runs/${run.id}/whatsapp`)); assert.ok(wa.rows.length > 0);
  const it = wa.rows[0]; ok(await api('accounts', 'POST', `/payroll/items/${it.item_id}/whatsapp-sent`, {}));
  assert.equal(ok(await api('accounts', 'GET', `/payroll/runs/${run.id}/whatsapp`)).sent, wa.sent + (it.wa_sent_at ? 0 : 1));
  ok(await api('accounts', 'POST', `/payroll/items/${it.item_id}/whatsapp-sent`, { undo: true }));
  const pf = ok(await api('accounts', 'GET', `/payroll/runs/${run.id}/statutory?kind=pf`)); assert.ok(pf.rows.length > 0, 'PF rows'); const p0 = pf.rows[0];
  assert.equal(p0.eps_wages, Math.min(p0.epf_wages, 15000)); assert.equal(p0.er_diff, Math.round(p0.epf_wages * 0.12) - p0.eps); assert.ok(pf.missing > 0, 'UAN not filled yet → warned');
  const ecr = await api('accounts', 'GET', `/payroll/runs/${run.id}/statutory?kind=pf&format=ecr`); assert.equal(ecr.status, 200); assert.equal(ecr.buf.toString().split('\n')[0].split('#~#').length, 11);
  for (const k of ['esi', 'pt', 'tds']) { const x = await api('accounts', 'GET', `/payroll/runs/${run.id}/statutory?kind=${k}&format=xlsx`); assert.equal(x.status, 200); assert.equal(x.buf.subarray(0, 2).toString(), 'PK'); }
  assert.equal((await api('ravi', 'GET', `/payroll/runs/${run.id}/statutory?kind=pf`)).status, 403);
});

test('#18 incentive rule → earned on booking → approved into a salary month; bonus needs a second person', async () => {
  assert.equal((await api('accounts', 'POST', '/incentives/rules', { name: 'Too high', basis: 'percent', value: 35 })).status, 400);
  const rule = ok(await api('accounts', 'POST', '/incentives/rules', { name: 'Test booking incentive', basis: 'percent', value: 0.5, trigger: 'booking' }));
  ok(await api('accounts', 'POST', '/incentives/scan'));
  const adminEmp = ok(await api('admin', 'GET', '/auth/me')).employee?.id;
  const pend = ok(await api('accounts', 'GET', '/incentives?status=pending')).filter(x => x.rule_id === rule.id && x.employee_id !== adminEmp);
  if (pend.length) {
    assert.equal(pend[0].amount, Math.round(pend[0].base * 0.5) / 100);
    assert.equal((await api('accounts', 'POST', '/incentives/decide', { ids: [pend[0].id], decision: 'approved', period: later })).status, 403, 'maker cannot approve');
    ok(await api('admin', 'POST', '/incentives/decide', { ids: [pend[0].id], decision: 'approved', period: later }));
    const adj = ok(await api('admin', 'GET', `/m/payroll_adjustments?period=${later}`)); assert.ok(adj.some(a => a.label === 'Sales incentive'));
    ok(await api('accounts', 'POST', '/incentives/scan')); assert.equal(ok(await api('accounts', 'GET', '/incentives')).filter(x => x.rule_id === rule.id && x.booking_id === pend[0].booking_id).length, 1, 'paid once per booking');
  }
  ok(await api('accounts', 'PUT', `/incentives/rules/${rule.id}`, { is_active: false }));
  const b = ok(await api('accounts', 'POST', '/bonus-batches', { title: 'Test festival bonus', period: later, basis: 'fixed', value: 1000 }));
  const det = ok(await api('accounts', 'GET', `/bonus-batches/${b.id}`)); assert.ok(det.lines.length > 3); assert.ok(det.lines.every(l => l.amount === 1000));
  ok(await api('accounts', 'PUT', `/bonus-lines/${det.lines[0].id}`, { amount: 1500 }));
  ok(await api('accounts', 'POST', `/bonus-batches/${b.id}/submit`));
  assert.equal((await api('accounts', 'PUT', `/bonus-lines/${det.lines[0].id}`, { amount: 9 })).status, 409, 'locked after sending');
  assert.equal((await api('hr', 'POST', `/bonus-batches/${b.id}/decide`, { decision: 'rejected' })).status, 400, 'note needed');
  ok(await api('hr', 'POST', `/bonus-batches/${b.id}/decide`, { decision: 'approved' }));
  const adj = ok(await api('admin', 'GET', `/m/payroll_adjustments?period=${later}`)).filter(a => a.label === 'Test festival bonus');
  assert.equal(adj.length, det.lines.length); assert.ok(adj.some(a => Number(a.amount) === 1500));
});

test('#20 F&F statement: draft figures with gratuity estimate, saved lines, PDF', async () => {
  const did = await empId('deepak');
  let ex = ok(await api('hr', 'GET', '/exits')).find(x => x.employee_id === did && x.status !== 'settled');
  if (!ex) ex = ok(await api('hr', 'POST', '/exits', { employee_id: did, exit_type: 'resignation', last_working_day: todayS, reason: 'test' }));
  const f = ok(await api('hr', 'GET', `/exits/${ex.id}/fnf`)); assert.equal(f.final, false); assert.ok(f.lines.length >= 4); assert.equal(typeof f.gratuity.eligible, 'boolean');
  if (!f.gratuity.eligible) assert.equal(f.lines.find(l => /Gratuity/.test(l.label)).amount, 0);
  assert.equal((await api('ravi', 'GET', `/exits/${ex.id}/fnf`)).status, 403);
  const lines = [...f.lines, { kind: 'deduction', label: 'Notice pay shortfall', amount: 500 }];
  const s = ok(await api('hr', 'PUT', `/exits/${ex.id}/fnf`, { lines }));
  const g = ok(await api('hr', 'GET', `/exits/${ex.id}/fnf`)); assert.equal(g.final, true); assert.equal(g.net, s.net); assert.ok(g.lines.some(l => l.label === 'Notice pay shortfall'));
  const pdf = await api('hr', 'GET', `/exits/${ex.id}/fnf.pdf`); assert.equal(pdf.status, 200); assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-');
});
