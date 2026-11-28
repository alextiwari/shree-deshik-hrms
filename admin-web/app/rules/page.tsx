'use client';
import React, { useState } from 'react';
import { Plus, CheckCircle2, XCircle, Send, Eye } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, fmtD, inr, prevMonth, session, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const FIELDS = [
  { k: 'name', label: 'Rule name', req: true }, { k: 'effectiveFrom', label: 'Effective from', type: 'date', req: true },
  { k: 'dailyRequiredMin', label: 'Daily required (minutes)', type: 'number', hint: '480 = 8 h, 240 = 4 h' }, { k: 'weeklyRequiredMin', label: 'Weekly required (min, 0 = none)', type: 'number' }, { k: 'monthlyRequiredMin', label: 'Monthly required (min, 0 = none)', type: 'number' },
  { k: 'fullDayMin', label: 'Full day if worked ≥ (min)', type: 'number' }, { k: 'halfDayMin', label: 'Half day if worked ≥ (min)', type: 'number', hint: 'below = short hours (loss of pay)' },
  { k: 'perDayBasis', label: 'Per-day salary basis', type: 'select', empty: false, options: [['calendar', 'Calendar days'], ['fixed_26', 'Fixed 26'], ['fixed_30', 'Fixed 30']] },
  { k: 'lateFreePerMonth', label: 'Free late marks / month', type: 'number' }, { k: 'latePenaltyType', label: 'Extra late mark', type: 'select', empty: false, options: [['none', 'No deduction'], ['half_day', 'Half-day deduction'], ['fixed_amount', 'Fixed amount']] }, { k: 'latePenaltyAmount', label: 'Amount per late (₹)', type: 'number' },
  { k: 'earlyFreePerMonth', label: 'Free early exits / month', type: 'number' }, { k: 'earlyPenaltyType', label: 'Extra early exit', type: 'select', empty: false, options: [['none', 'No deduction'], ['half_day', 'Half-day deduction'], ['fixed_amount', 'Fixed amount']] }, { k: 'earlyPenaltyAmount', label: 'Amount per early exit (₹)', type: 'number' },
  { k: 'overtimeEnabled', label: 'Overtime eligible', type: 'check' }, { k: 'overtimeAfterMin', label: 'Overtime after (min worked)', type: 'number' }, { k: 'overtimeRate', label: 'Overtime rate (× hourly)', type: 'number', step: '0.25' },
  { k: 'holidayDutyRate', label: 'Holiday duty pay (×)', type: 'number', step: '0.5' }, { k: 'maxDeductionPercent', label: 'Flag if deductions exceed (%)', type: 'number' }, { k: 'notes', label: 'Notes', full: true },
];
const toForm = (r: any) => ({ name: r.name, effectiveFrom: r.effective_from, dailyRequiredMin: r.daily_required_min, weeklyRequiredMin: r.weekly_required_min, monthlyRequiredMin: r.monthly_required_min, fullDayMin: r.full_day_min, halfDayMin: r.half_day_min,
  lateFreePerMonth: r.late_free_per_month, latePenaltyType: r.late_penalty_type, latePenaltyAmount: r.late_penalty_amount, earlyFreePerMonth: r.early_free_per_month, earlyPenaltyType: r.early_penalty_type, earlyPenaltyAmount: r.early_penalty_amount,
  overtimeEnabled: r.overtime_enabled, overtimeAfterMin: r.overtime_after_min, overtimeRate: r.overtime_rate, holidayDutyRate: r.holiday_duty_rate, perDayBasis: r.per_day_basis, maxDeductionPercent: r.max_deduction_percent, notes: r.notes || '' });

export default function Rules() {
  const [tab, setTab] = useState('rules');
  const [rules, reload] = useLoad<any[]>('/rules'); const [asgs, rAsg] = useLoad<any[]>('/rules/assignments'); const [emps] = useLoad<any>('/employees?pageSize=200');
  const [deps] = useLoad<any[]>('/departments'); const [des] = useLoad<any[]>('/designations'); const [projects] = useLoad<any[]>('/projects'); const [sites] = useLoad<any[]>('/sites');
  const [edit, setEdit] = useState<any>(null); const [pv, setPv] = useState<any>(null); const [pvRes, setPvRes] = useState<any>(null); const [asg, setAsg] = useState<any>(null);
  const me = session()?.user;
  async function save() {
    const { mode, id, ruleKey, ...f } = edit;
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' && v !== '' && !isNaN(Number(v)) && !['name', 'notes', 'effectiveFrom'].includes(k) ? Number(v) : v]).filter(([, v]) => v !== ''));
    const call = mode === 'new' ? api('/rules', { body: { ruleKey, ...body } }) : mode === 'version' ? api(`/rules/${ruleKey}/versions`, { body }) : api(`/rules/${id}`, { method: 'PATCH', body });
    if (await act(() => call, 'Saved as draft – submit it for approval', toast, reload)) setEdit(null);
  }
  const scopeOpts: any = { department: deps, designation: des, project: projects, site: sites, employee: (emps?.rows || []).map((e: any) => ({ id: e.id, name: e.full_name })) };
  const scopeName = (a: any) => (a.scope_type === 'company' ? 'Whole company' : `${a.scope_type}: ${(scopeOpts[a.scope_type] || []).find((x: any) => x.id === a.scope_id)?.name ?? a.scope_id}`);
  return (
    <Shell title="Rules Engine">
      <Page title="Attendance Conditions & Salary Rules" sub="Module 7 · versioned, effective-dated rules · preview before approval · Super Admin approval (creator cannot approve)"
        actions={can('rules.write') && <button className="btn primary" onClick={() => setEdit({ mode: 'new', ruleKey: '', ...toForm({ name: '', effective_from: todayIST(), daily_required_min: 480, weekly_required_min: 0, monthly_required_min: 0, full_day_min: 480, half_day_min: 240, late_free_per_month: 3, late_penalty_type: 'none', late_penalty_amount: 0, early_free_per_month: 2, early_penalty_type: 'none', early_penalty_amount: 0, overtime_enabled: false, overtime_after_min: 0, overtime_rate: 1, holiday_duty_rate: 1, per_day_basis: 'calendar', max_deduction_percent: 50 }) })}><Plus size={16} />New rule</button>}>
        <Tabs value={tab} onChange={setTab} tabs={[['rules', 'Rules & versions'], ['asg', 'Who uses which rule']]} />
        {tab === 'rules' && <Card pad={false}><div className="pad"><Table rows={rules || []} empty="No rules yet" cols={[
          { h: 'Rule', text: (r: any) => r.name, render: (r: any) => <div style={{ minWidth: 170 }}><b>{r.name}</b><div className="small muted">key: {r.rule_key}</div></div> }, { h: 'Ver.', right: true, key: 'version' },
          { h: 'Full / half day', text: (r: any) => `${(r.full_day_min / 60).toFixed(2)} h / ${(r.half_day_min / 60).toFixed(2)} h` }, { h: 'Effective', text: (r: any) => fmtD(r.effective_from) },
          { h: 'Status', render: (r: any) => <Status s={r.status} />, text: (r: any) => r.status }, { h: 'Made / approved by', text: (r: any) => `${r.created_by_login || '—'} / ${r.approved_by_login || '—'}` },
          { h: '', nosort: true, render: (r: any) => <div className="row sm-gap">
            <button className="btn sm" onClick={() => { setPv({ id: r.id, name: `${r.name} v${r.version}`, employeeId: '', period: prevMonth() }); setPvRes(null); }}><Eye size={14} />Preview</button>
            {can('rules.write') && ['draft', 'rejected'].includes(r.status) && <><button className="btn sm" onClick={() => setEdit({ mode: 'edit', id: r.id, ...toForm(r) })}>Edit</button><button className="btn sm primary" onClick={() => act(() => api(`/rules/${r.id}/submit`, { body: {} }), 'Submitted for approval', toast, reload)}><Send size={14} />Submit</button></>}
            {can('rules.write') && r.status === 'approved' && <button className="btn sm" onClick={() => setEdit({ mode: 'version', ruleKey: r.rule_key, ...toForm(r), effectiveFrom: todayIST() })}>New version</button>}
            {can('rules.approve') && r.status === 'pending_approval' && <>
              <button className="btn sm ok" onClick={() => act(() => api(`/rules/${r.id}/approve`, { body: {} }), 'Rule approved', toast, reload)}><CheckCircle2 size={14} />Approve</button>
              <button className="btn sm bad" onClick={() => { const reason = window.prompt?.('Reason for rejection') || ''; if (reason) act(() => api(`/rules/${r.id}/reject`, { body: { reason } }), 'Rejected', toast, reload); }}><XCircle size={14} />Reject</button></>}
          </div> }]} />
          {rules?.some((r: any) => r.rejection_reason) && <p className="small muted mt">Rejected versions show their reason when opened for editing.</p>}</div></Card>}
        {tab === 'asg' && <Card right={can('rules.write') && <button className="btn primary" onClick={() => setAsg({ scopeType: 'company', effectiveFrom: todayIST() })}><Plus size={16} />Assign</button>} title="Assignments (most specific wins: employee › site › project › designation › department › company)">
          <Table rows={asgs || []} cols={[{ h: 'Rule', key: 'rule_key' }, { h: 'Applies to', text: scopeName }, { h: 'From', text: (a: any) => fmtD(a.effective_from) }, { h: 'Until', text: (a: any) => (a.effective_to ? fmtD(a.effective_to) : '—') },
            ...(can('rules.write') ? [{ h: '', nosort: true, render: (a: any) => !a.effective_to && <button className="btn sm" onClick={() => act(() => api(`/rules/assignments/${a.id}`, { method: 'DELETE' }), 'Assignment ended today', toast, rAsg)}>End</button> }] : [])]} /></Card>}
        {edit && <Modal title={edit.mode === 'new' ? 'New rule (draft)' : edit.mode === 'version' ? `New version of ${edit.ruleKey}` : 'Edit draft'} wide onClose={() => setEdit(null)}
          footer={<><span className="small muted grow">A saved rule is a draft. It applies only after Super Admin approval, from its effective date.</span><button className="btn primary" onClick={save}>Save draft</button></>}>
          {edit.mode === 'new' && <Form value={edit} onChange={setEdit} fields={[{ k: 'ruleKey', label: 'Rule key (e.g. office-staff)', req: true, hint: 'lowercase letters, digits, hyphens' }]} />}
          <Form value={edit} onChange={setEdit} fields={FIELDS} cols={3} />
        </Modal>}
        {pv && <Modal title={`Preview – ${pv.name}`} wide onClose={() => setPv(null)} footer={<button className="btn primary" onClick={() => api(`/rules/${pv.id}/preview`, { body: { employeeId: Number(pv.employeeId), period: pv.period } }).then(setPvRes).catch((e) => toast(e.message, 'bad'))}>Run preview</button>}>
          <p className="small muted">Runs this version on the employee’s real attendance and compares with the rule currently applied. Nothing is saved.</p>
          <Form value={pv} onChange={setPv} fields={[{ k: 'employeeId', label: 'Employee', type: 'select', num: true, options: (emps?.rows || []).map((e: any) => [e.id, e.full_name]) }, { k: 'period', label: 'Month (YYYY-MM)' }]} />
          {pvRes && <div className="grid g2 tight">{[['This version', pvRes.preview], ['Current rule', pvRes.current]].map(([t, x]: any) => <div key={t} className="result"><span className="small muted">{t}{x?.rule ? ` – ${x.rule}` : ''}</span>
            {x ? <><b>{inr(x.net)}</b><span className="small">Payable {x.payableDays} days · deductions {inr(x.deductions)} · earnings {inr(x.earnings)}</span></> : <b>No rule applies</b>}</div>)}
            {pvRes.difference != null && <div className="result"><span className="small muted">Difference in net pay</span><b className={pvRes.difference < 0 ? 'bad-t' : 'ok-t'}>{pvRes.difference > 0 ? '+' : ''}{inr(pvRes.difference)}</b></div>}</div>}
        </Modal>}
        {asg && <Modal title="Assign rule" onClose={() => setAsg(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/rules/assignments', { body: { ...asg, scopeId: asg.scopeType === 'company' ? null : asg.scopeId } }), 'Rule assigned', toast, rAsg)) setAsg(null); }}>Assign</button>}>
          <Form value={asg} onChange={setAsg} fields={[{ k: 'ruleKey', label: 'Rule', type: 'select', options: [...new Set((rules || []).map((r: any) => r.rule_key))] },
            { k: 'scopeType', label: 'Applies to', type: 'select', empty: false, options: [['company', 'Whole company'], ['department', 'Department'], ['designation', 'Designation'], ['project', 'Project'], ['site', 'Site'], ['employee', 'Employee (special exception)']] },
            ...(asg.scopeType !== 'company' ? [{ k: 'scopeId', label: 'Which one', type: 'select', num: true, options: (scopeOpts[asg.scopeType] || []).map((x: any) => [x.id, x.name]) }] : []), { k: 'effectiveFrom', label: 'From', type: 'date' }]} /></Modal>}
      </Page>
    </Shell>
  );
}
