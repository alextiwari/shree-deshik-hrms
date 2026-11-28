'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { FormFields, FieldDef } from '@/components/Form';
import { Badge, Modal, PageHead, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { post, fmtDate, fmtDT, inr, thisPeriod } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const flat = (o: any, p = ''): any => Object.entries(o ?? {}).reduce((a: any, [k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? { ...a, ...flat(v, p + k + '.') } : { ...a, [p + k]: v }), {});
const unflat = (f: any) => { const o: any = {}; for (const [k, v] of Object.entries(f)) { if (v === '' || v === undefined) continue; const ps = k.split('.'); let c = o; ps.slice(0, -1).forEach(x => (c = c[x] ??= {})); c[ps[ps.length - 1]] = v; } return o; };
const PEN = (k: string, label: string): FieldDef[] => [
  { name: `${k}.method`, label: `${label} – deduction method`, type: 'select', options: [['none', 'No deduction'], ['fixed_per_instance', 'Fixed ₹ per instance'], ['per_minute', '₹ per minute'], ['half_day_after_n', 'Half-day cut after every N instances']] },
  { name: `${k}.amount`, label: `${label} – amount (₹)`, type: 'number', showIf: v => ['fixed_per_instance', 'per_minute'].includes(v[`${k}.method`]) },
  { name: `${k}.free_instances`, label: `${label} – free instances / month`, type: 'number', showIf: v => ['fixed_per_instance', 'half_day_after_n'].includes(v[`${k}.method`]) },
  { name: `${k}.free_minutes`, label: `${label} – free minutes / month`, type: 'number', showIf: v => v[`${k}.method`] === 'per_minute' },
  { name: `${k}.n`, label: `${label} – N (instances per half-day)`, type: 'number', showIf: v => v[`${k}.method`] === 'half_day_after_n' },
];
const SALARY: FieldDef[] = [
  { name: 'days_basis', label: 'Per-day rate basis', type: 'select', options: [['calendar', 'Calendar days of month'], ['fixed', 'Fixed number of days'], ['working_days', 'Working days (excl. offs/holidays)']] },
  { name: 'fixed_days', label: 'Fixed days', type: 'number', showIf: v => v.days_basis === 'fixed' },
  { name: 'half_day_pay_fraction', label: 'Half-day pay fraction', type: 'number', step: '0.05', hint: '0.5 = half day paid at 50%' },
  { name: 'short_hours', label: 'Short hours treatment', type: 'select', options: [['none', 'No deduction'], ['prorata', 'Pro-rata deduction of missing time']] },
  { name: 'paid_weekly_offs', label: 'Weekly offs paid (daily/hourly staff)', type: 'bool' }, { name: 'paid_holidays', label: 'Holidays paid', type: 'bool' },
  ...PEN('late', 'Late arrival'), ...PEN('early_departure', 'Early departure'),
  { name: 'overtime.enabled', label: 'Pay overtime', type: 'bool' }, { name: 'overtime.rate_multiplier', label: 'Overtime rate (× hourly rate)', type: 'number', step: '0.25', showIf: v => v['overtime.enabled'], hint: 'Factories Act requires 2× for covered workers' },
  { name: 'prorate_fixed_allowances', label: 'Prorate fixed allowances for unpaid days', type: 'bool' }, { name: 'basic_percent_of_gross', label: 'Basic as % of gross (PF wage)', type: 'number' },
  { name: 'statutory.pf.enabled', label: 'Provident Fund (employee share)', type: 'bool' }, { name: 'statutory.pf.employee_percent', label: 'PF %', type: 'number', showIf: v => v['statutory.pf.enabled'] }, { name: 'statutory.pf.wage_ceiling', label: 'PF wage ceiling (₹)', type: 'number', showIf: v => v['statutory.pf.enabled'] },
  { name: 'statutory.esi.enabled', label: 'ESI (employee share)', type: 'bool' }, { name: 'statutory.esi.employee_percent', label: 'ESI %', type: 'number', step: '0.01', showIf: v => v['statutory.esi.enabled'] }, { name: 'statutory.esi.gross_ceiling', label: 'ESI gross ceiling (₹)', type: 'number', showIf: v => v['statutory.esi.enabled'] },
  { name: 'statutory.professional_tax.enabled', label: 'Professional tax', type: 'bool' }, { name: 'statutory.professional_tax.monthly_amount', label: 'PT per month (₹)', type: 'number', showIf: v => v['statutory.professional_tax.enabled'] },
  { name: 'max_total_deduction_percent', label: 'Deduction cap (% of wages) – flags for review', type: 'number', hint: 'Payment of Wages Act s.7(3) limits total deductions' }, { name: 'minimum_wage_monthly', label: 'Minimum wage check (₹/month, optional)', type: 'number' },
];
const ATT: FieldDef[] = [
  { name: 'required_daily_minutes', label: 'Required minutes / day (optional override)', type: 'number', hint: 'Blank = employee daily hours, else shift length − break. No fixed 8 hours.' },
  { name: 'full_day_threshold.type', label: 'Full-day threshold type', type: 'select', options: [['percent', '% of required time'], ['minutes', 'Minutes worked']] }, { name: 'full_day_threshold.value', label: 'Full-day threshold value', type: 'number' },
  { name: 'half_day_threshold.type', label: 'Half-day threshold type', type: 'select', options: [['percent', '% of required time'], ['minutes', 'Minutes worked']] }, { name: 'half_day_threshold.value', label: 'Half-day threshold value', type: 'number', hint: 'Below this = absent' },
  { name: 'late_grace_minutes', label: 'Late grace (minutes, overrides shift)', type: 'number' }, { name: 'early_leave_grace_minutes', label: 'Early-leaving grace (minutes)', type: 'number' },
  { name: 'missing_punch_treatment', label: 'Missing punch treatment', type: 'select', options: [['missed_punch', 'Flag as missed punch (unpaid until corrected)'], ['absent', 'Absent'], ['half_day', 'Half day'], ['full_day', 'Full day']] },
  { name: 'overtime.enabled', label: 'Overtime eligible', type: 'bool' }, { name: 'overtime.min_minutes_beyond_required', label: 'OT starts after extra minutes', type: 'number', showIf: v => v['overtime.enabled'] }, { name: 'overtime.max_minutes_per_day', label: 'Max OT minutes / day', type: 'number', showIf: v => v['overtime.enabled'] },
];

function Builder({ kind, base, onClose, onDone }: any) {
  const [v, setV] = useState<any>({ ...flat(base?.rules), _key: base?.policy_key ?? '', _name: base?.name ?? '', _eff: '', _reason: '' }); const [err, setErr] = useState<any>(null);
  const [draft, setDraft] = useState<any>(null); const [pv, setPv] = useState<any>(null); const [pvIn, setPvIn] = useState({ employee_id: '', period: thisPeriod() });
  const emps = useLoad<any[]>('/employees'); const toast = useToast();
  const create = async () => { setErr(null); try { const rules = unflat(Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('_')))); setDraft(await post('/policies', { policy_key: v._key, kind, name: v._name, rules, effective_from: v._eff, change_reason: v._reason })); toast('Draft saved — preview, then submit for approval'); } catch (e) { setErr(e); } };
  const preview = async () => { setErr(null); try { setPv(await post(`/policies/${draft.id}/preview`, { employee_id: Number(pvIn.employee_id), period: pvIn.period })); } catch (e) { setErr(e); } };
  const submit = async () => { try { await post(`/policies/${draft.id}/submit`); toast('Submitted for authorized approval'); onDone(); } catch (e) { setErr(e); } };
  return <Modal size="xl" title={`${draft ? `Draft v${draft.version} – ` : 'New version – '}${kind} policy`} onClose={onClose}
    footer={!draft ? <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={create}>Save draft</button></> : <><button className="btn" onClick={onClose}>Close (keep draft)</button><button className="btn primary" onClick={submit}><I.Send size={15} />Submit for approval</button></>}>
    <ErrorBox e={err} />
    {!draft ? <><div className="form mb"><FormFields fields={[{ name: '_key', label: 'Policy key', required: true, hint: 'Employees reference this key; "default" applies to everyone without a key' }, { name: '_name', label: 'Policy name', required: true }, { name: '_eff', label: 'Effective from', type: 'date', required: true, hint: 'Cannot be inside a finalized payroll period' }, { name: '_reason', label: 'Reason for change', required: true }]} value={v} onChange={setV} /></div>
      <h3 className="mb">Rules</h3><FormFields fields={kind === 'salary' ? SALARY : ATT} value={v} onChange={setV} /></> :
      <><div className="note mb">Draft saved. Preview the effect on a real employee before sending it for approval. Nothing changes for payroll until an authorized approver activates it.</div>
        <div className="row mb"><select className="btn" value={pvIn.employee_id} onChange={e => setPvIn({ ...pvIn, employee_id: e.target.value })}><option value="">Employee…</option>{emps.data?.map(e => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}</select><input className="btn" type="month" value={pvIn.period} onChange={e => setPvIn({ ...pvIn, period: e.target.value })} /><button className="btn dark" disabled={!pvIn.employee_id} onClick={preview}><I.Eye size={15} />Calculation preview</button></div>
        {pv && <div className="grid g2">{(['current', 'proposed'] as const).map(k => <div key={k} className="card"><div className="card-h"><h3>{k === 'current' ? 'Current rules' : 'Proposed rules'}</h3><b className="right">Net {inr(pv[k].net)}</b></div><div className="card-b">
          {pv[k].earnings.map((l: any) => <div key={l.code} className="kv"><span>{l.label}<div className="small muted">{l.reason}</div></span><b>{inr(l.amount)}</b></div>)}
          {pv[k].deductions.map((l: any) => <div key={l.code} className="kv"><span style={{ color: 'var(--c-danger)' }}>− {l.label}<div className="small muted">{l.reason}</div></span><b style={{ color: 'var(--c-danger)' }}>{inr(l.amount)}</b></div>)}</div></div>)}
          <div className="span2"><Badge c={pv.difference.net < 0 ? 'b-red' : 'b-green'}>Net difference {inr(pv.difference.net)}</Badge></div></div>}</>}
  </Modal>;
}

function Rules() {
  const { can } = useApp(); const [kind, setKind] = useState('salary');
  const { data, reload } = useLoad<any[]>(`/policies?kind=${kind}`, [kind]); const [build, setBuild] = useState<any>(null); const [view, setView] = useState<any>(null);
  const groups: Record<string, any[]> = {}; (data ?? []).forEach(p => (groups[p.policy_key] ??= []).push(p));
  return <>
    <PageHead title="Salary & Attendance Rules" sub="No hardcoded company policy: every threshold, deduction and rate is configured here, versioned with effective dates, previewed and approved before use">
      {can('policies.manage') && <button className="btn primary" onClick={() => setBuild({ base: null })}><I.Plus size={15} />New {kind} policy</button>}</PageHead>
    <Tabs tabs={[['salary', 'Salary calculation policies'], ['attendance', 'Attendance condition rules']]} value={kind} onChange={setKind} />
    <div className="grid g2">{Object.entries(groups).map(([key, vs]) => { const act = vs.find(x => x.status === 'active') ?? vs[0];
      return <div key={key} className="card"><div className="card-h"><div><h3>{act.name}</h3><div className="small muted">key <span className="mono">{key}</span> · applies to {act.employees} employee(s)</div></div>{can('policies.manage') && <button className="btn sm right" onClick={() => setBuild({ base: act })}><I.GitBranch size={13} />New version</button>}</div>
        <div className="card-b">{vs.map(p => <div key={p.id} className="kv" style={{ cursor: 'pointer' }} onClick={() => setView(p)}><span><b>v{p.version}</b> · effective {fmtDate(p.effective_from)}<div className="small muted">{p.change_reason} — by {p.created_by_email ?? 'setup'}{p.approved_by_email && `, approved by ${p.approved_by_email}`}</div></span><Badge s={p.status} /></div>)}</div></div>; })}</div>
    {build && <Builder kind={kind} base={build.base} onClose={() => { setBuild(null); reload(); }} onDone={() => { setBuild(null); reload(); }} />}
    {view && <Modal size="lg" title={`${view.name} v${view.version}`} onClose={() => setView(null)}><div className="row mb"><Badge s={view.status} /><span className="muted small">Effective {fmtDate(view.effective_from)} · created {fmtDT(view.created_at)}</span></div>
      <div className="grid g2">{Object.entries(flat(view.rules)).map(([k, v]) => <div key={k} className="kv"><span className="muted">{k.replace(/[._]/g, ' ')}</span><b>{String(v)}</b></div>)}</div>
      {view.status === 'draft' && can('policies.manage') && <button className="btn primary mt" onClick={async () => { await post(`/policies/${view.id}/submit`); setView(null); reload(); }}>Submit for approval</button>}</Modal>}
  </>;
}
export default function Page() { return <AdminPage><Rules /></AdminPage>; }
