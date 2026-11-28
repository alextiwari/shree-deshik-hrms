'use client';
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, Drawer, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, fmtD, fmtDT, inr, session, thisMonth, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const METHOD: Record<string, string> = { fixed_monthly: 'Fixed per month', per_present_day: 'Per day worked', per_km: 'Per km (claimed)', per_trip: 'Per trip (claimed)', actual_claim: 'Actual bills (claimed)' };
export default function Allowances() {
  const me = session()?.user;
  const [tab, setTab] = useState('assignments');
  const [types, rTypes] = useLoad<any[]>('/allowances/types');
  const [asg, rAsg] = useLoad<any[]>('/allowances/assignments');
  const [adv, rAdv] = useLoad<any[]>(tab === 'advances' ? '/advances' : null, [tab]);
  const [emps] = useLoad<any>('/employees?pageSize=200'); const [deps] = useLoad<any[]>('/departments'); const [desig] = useLoad<any[]>('/designations'); const [projects] = useLoad<any[]>('/projects');
  const [t, setT] = useState<any>(null); const [a, setA] = useState<any>(null); const [s, setS] = useState<any>(null); const [hist, setHist] = useState<any>(null); const [ad, setAd] = useState<any>(null); const [dec, setDec] = useState<any>(null);
  const scopeOpts = (k: string) => (k === 'employee' ? (emps?.rows || []).map((e: any) => [e.id, `${e.full_name} (${e.code})`]) : k === 'department' ? (deps || []).map((d: any) => [d.id, d.name])
    : k === 'designation' ? (desig || []).map((d: any) => [d.id, d.name]) : (projects || []).map((p: any) => [p.id, p.name]));
  const pending = (asg || []).filter((x: any) => x.status === 'pending_approval').length;
  return (
    <Shell title="Allowances & Advances">
      <Page title="Allowances, Benefits & Advances" sub="Module 15 · every change needs approval by a second person; payroll picks up only approved, effective amounts"
        actions={can('allowances.write') && <><button className="btn" onClick={() => setAd({ kind: 'advance', startPeriod: thisMonth() })}><Plus size={16} />Advance / loan</button>
          <button className="btn primary" onClick={() => setA({ scopeType: 'employee', effectiveFrom: todayIST() })}><Plus size={16} />Assign allowance</button></>}>
        <Tabs value={tab} onChange={setTab} tabs={[['assignments', `Assignments${pending ? ` (${pending} to approve)` : ''}`], ['types', 'Allowance types'], ['advances', 'Advances & loans']]} />
        {tab === 'assignments' && <Card pad={false}><div className="pad"><Table rows={asg || []} filters={[{ key: 's', label: 'Status', get: (x: any) => x.status }, { key: 't', label: 'Allowance', get: (x: any) => x.type_name }]} cols={[
          { h: 'Allowance', text: (x: any) => x.type_name, render: (x: any) => <><b>{x.type_name}</b><div className="small muted">{METHOD[x.calc_method]}</div></> },
          { h: 'Applies to', text: (x: any) => x.scope_name, render: (x: any) => <>{x.scope_name}<div className="small muted">{x.scope_type}</div></> },
          { h: 'Rate', right: true, text: (x: any) => inr(x.rate) }, { h: 'Monthly cap', right: true, text: (x: any) => inr(x.monthly_cap) },
          { h: 'Effective', text: (x: any) => `${fmtD(x.effective_from)} → ${x.effective_to ? fmtD(x.effective_to) : 'open'}` }, { h: 'Status', render: (x: any) => <Status s={x.status} />, text: (x: any) => x.status },
          { h: 'By', text: (x: any) => `${x.created_by_login}${x.approved_by_login ? ` / ✓ ${x.approved_by_login}` : ''}` },
          { h: '', nosort: true, render: (x: any) => <div className="row nowrap">
            {x.status === 'pending_approval' && can('allowances.approve') && x.created_by !== me?.id && <><button className="btn ok sm" onClick={() => act(() => api(`/allowances/assignments/${x.id}/approve`, { body: {} }), 'Approved', toast, rAsg)}>Approve</button>
              <button className="btn bad sm" onClick={() => { const c = prompt('Reason for rejection'); if (c) act(() => api(`/allowances/assignments/${x.id}/reject`, { body: { comment: c } }), 'Rejected', toast, rAsg); }}>Reject</button></>}
            {x.status === 'pending_approval' && x.created_by === me?.id && <span className="small muted">waiting for a second person</span>}
            {['active', 'paused'].includes(x.status) && can('allowances.write') && <button className="btn sm" onClick={() => setS({ id: x.id, action: x.status === 'active' ? 'pause' : 'resume', reason: '', effectiveTo: todayIST() })}>Change</button>}
            <button className="btn sm" onClick={async () => setHist({ x, rows: await api(`/allowances/assignments/${x.id}/history`) })}>History</button></div> }]} /></div></Card>}
        {tab === 'types' && <Card right={can('allowances.write') && <button className="btn" onClick={() => setT({ calcMethod: 'fixed_monthly', defaultRate: 0, prorate: true, isActive: true })}><Plus size={16} />Allowance type</button>}>
          <Table search={false} rows={types || []} onRow={(x: any) => can('allowances.write') && setT({ id: x.id, code: x.code, name: x.name, calcMethod: x.calc_method, defaultRate: x.default_rate, monthlyCap: x.monthly_cap ?? '', prorate: x.prorate, isActive: x.is_active })}
            cols={[{ h: 'Code', key: 'code' }, { h: 'Name', key: 'name' }, { h: 'How it is paid', text: (x: any) => METHOD[x.calc_method] }, { h: 'Default rate', right: true, text: (x: any) => inr(x.default_rate) }, { h: 'Monthly cap', right: true, text: (x: any) => inr(x.monthly_cap) },
              { h: 'Pro-rata', text: (x: any) => (x.calc_method === 'fixed_monthly' ? (x.prorate ? 'Yes' : 'No') : '—') }, { h: 'Active', text: (x: any) => (x.is_active ? 'Yes' : 'No') }]} />
          <p className="small muted mt">“Fixed per month” and “Per day worked” are added to payroll automatically. Per-km, per-trip and actual-bill allowances are claimed through Expenses (link the expense category to the allowance for its rate).
            When several assignments apply, the most specific wins: employee → project → designation → department.</p></Card>}
        {tab === 'advances' && <Card><Table rows={adv || []} onRow={(x: any) => x.status === 'pending_approval' && can('allowances.approve') && x.created_by !== me?.id && setDec({ id: x.id, x, decision: 'approve', paidOn: todayIST() })} cols={[
          { h: 'Employee', text: (x: any) => `${x.full_name} (${x.code})` }, { h: 'Type', key: 'kind' }, { h: 'Amount', right: true, text: (x: any) => inr(x.amount) }, { h: 'Per month', right: true, text: (x: any) => inr(x.monthly_recovery) },
          { h: 'From', key: 'start_period' }, { h: 'Recovered', right: true, text: (x: any) => inr(x.recovered) }, { h: 'Outstanding', right: true, render: (x: any) => <b>{inr(x.outstanding)}</b>, sort: (x: any) => Number(x.outstanding) },
          { h: 'Status', render: (x: any) => <Status s={x.status} />, text: (x: any) => x.status }, { h: 'Reason', key: 'reason' }]} />
          <p className="small muted mt">Instalments are deducted in payroll and recorded when the month is locked; anything left is recovered in the Full & Final settlement. Recovery never takes net pay below zero.</p></Card>}

        {t && <Modal title={t.id ? `Edit ${t.code}` : 'New allowance type'} onClose={() => setT(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { code: t.code, name: t.name, calcMethod: t.calcMethod, defaultRate: Number(t.defaultRate) || 0, monthlyCap: t.monthlyCap === '' || t.monthlyCap == null ? null : Number(t.monthlyCap), prorate: !!t.prorate, isActive: !!t.isActive };
          if (await act(() => (t.id ? api(`/allowances/types/${t.id}`, { method: 'PUT', body }) : api('/allowances/types', { body })), 'Saved', toast, rTypes)) setT(null);
        }}>Save</button>}><Form value={t} onChange={setT} fields={[{ k: 'code', label: 'Code (e.g. PETROL)', req: true }, { k: 'name', label: 'Name', req: true },
          { k: 'calcMethod', label: 'How it is paid', type: 'select', empty: false, options: Object.entries(METHOD) }, { k: 'defaultRate', label: 'Default rate ₹', type: 'number' }, { k: 'monthlyCap', label: 'Monthly cap ₹ (optional)', type: 'number' },
          { k: 'prorate', label: 'Pro-rata for unpaid days (fixed monthly)', type: 'check' }, { k: 'isActive', label: 'Active', type: 'check' }]} /></Modal>}
        {a && <Modal title="Assign allowance" onClose={() => setA(null)} footer={<button className="btn primary" onClick={async () => {
          const body: any = { allowanceTypeId: a.allowanceTypeId, scopeType: a.scopeType, scopeId: a.scopeId, effectiveFrom: a.effectiveFrom, note: a.note || undefined };
          if (a.rate !== '' && a.rate != null) body.rate = Number(a.rate); if (a.monthlyCap !== '' && a.monthlyCap != null) body.monthlyCap = Number(a.monthlyCap); if (a.effectiveTo) body.effectiveTo = a.effectiveTo;
          if (await act(() => api('/allowances/assignments', { body }), 'Sent for approval', toast, rAsg)) setA(null);
        }}>Send for approval</button>}><Form value={a} onChange={setA} fields={[{ k: 'allowanceTypeId', label: 'Allowance', type: 'select', num: true, req: true, options: (types || []).filter((x: any) => x.is_active).map((x: any) => [x.id, `${x.name} – ${METHOD[x.calc_method]}`]) },
          { k: 'scopeType', label: 'Give to', type: 'select', empty: false, options: [['employee', 'One employee'], ['department', 'A department'], ['designation', 'A designation'], ['project', 'Everyone on a project']] },
          { k: 'scopeId', label: 'Which', type: 'select', num: true, req: true, options: scopeOpts(a.scopeType) }, { k: 'rate', label: 'Rate ₹ (blank = default)', type: 'number' }, { k: 'monthlyCap', label: 'Monthly cap ₹ (optional)', type: 'number' },
          { k: 'effectiveFrom', label: 'Effective from', type: 'date' }, { k: 'effectiveTo', label: 'Expires on (optional)', type: 'date' }, { k: 'note', label: 'Note', full: true }]} /></Modal>}
        {s && <Modal title="Change allowance" onClose={() => setS(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/allowances/assignments/${s.id}/status`, { body: { action: s.action, reason: s.reason, effectiveTo: s.action === 'discontinue' ? s.effectiveTo : undefined } }), 'Updated', toast, rAsg)) setS(null); }}>Save</button>}>
          <Form value={s} onChange={setS} cols={1} fields={[{ k: 'action', label: 'Action', type: 'select', empty: false, options: [['pause', 'Pause (temporarily stop)'], ['resume', 'Resume'], ['discontinue', 'Discontinue from a date']] },
            ...(s.action === 'discontinue' ? [{ k: 'effectiveTo', label: 'Last date', type: 'date' }] : []), { k: 'reason', label: 'Reason', req: true }]} /></Modal>}
        {hist && <Drawer title={`${hist.x.type_name} – ${hist.x.scope_name}`} sub="Change history" onClose={() => setHist(null)}>
          <ul className="chain">{hist.rows.map((h: any) => <li key={h.id} className="approved"><b>{h.action}</b> · {h.login} · <span className="small muted">{fmtDT(h.at)}</span><div className="small">{Object.entries(h.detail).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${v}`).join(' · ')}</div></li>)}</ul></Drawer>}
        {ad && <Modal title="Salary advance / loan" onClose={() => setAd(null)} footer={<button className="btn primary" onClick={async () => {
          try { const r: any = await api('/advances', { body: { ...ad, amount: Number(ad.amount), monthlyRecovery: Number(ad.monthlyRecovery) } }); toast(r.warning || 'Sent for approval', r.warning ? 'bad' : 'ok'); setAd(null); setTab('advances'); rAdv(); } catch (e: any) { toast(e.message, 'bad'); }
        }}>Send for approval</button>}><Form value={ad} onChange={setAd} fields={[{ k: 'employeeId', label: 'Employee', type: 'select', num: true, req: true, options: (emps?.rows || []).filter((e: any) => e.status !== 'Exited').map((e: any) => [e.id, `${e.full_name} (${e.code})`]) },
          { k: 'kind', label: 'Type', type: 'select', empty: false, options: [['advance', 'Salary advance'], ['loan', 'Loan']] }, { k: 'amount', label: 'Amount ₹', type: 'number', req: true }, { k: 'monthlyRecovery', label: 'Recover per month ₹', type: 'number', req: true },
          { k: 'startPeriod', label: 'First recovery month', type: 'month' }, { k: 'reason', label: 'Reason', req: true, full: true }]} />
          <p className="small muted">Keep the employee’s written agreement for the recovery schedule.</p></Modal>}
        {dec && <Modal title={`Decide ${dec.x.kind} – ${dec.x.full_name}`} onClose={() => setDec(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/advances/${dec.id}/decide`, { body: { decision: dec.decision, comment: dec.comment || undefined, paidOn: dec.paidOn, paymentReference: dec.paymentReference || undefined } }), 'Saved', toast, rAdv)) setDec(null); }}>Save</button>}>
          <p>{inr(dec.x.amount)} · {inr(dec.x.monthly_recovery)}/month from {dec.x.start_period} · “{dec.x.reason}”</p>
          <Form value={dec} onChange={setDec} fields={[{ k: 'decision', label: 'Decision', type: 'select', empty: false, options: [['approve', 'Approve'], ['reject', 'Reject']] },
            ...(dec.decision === 'approve' ? [{ k: 'paidOn', label: 'Paid on', type: 'date' }, { k: 'paymentReference', label: 'Payment reference' }] : [{ k: 'comment', label: 'Reason', req: true }])]} /></Modal>}
        <Badge tone="muted">Every change is recorded with who made it and who approved it</Badge>
      </Page>
    </Shell>
  );
}
