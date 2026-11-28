'use client';
import React, { useState } from 'react';
import { Calculator, CheckCircle2, Lock, FileDown, AlertTriangle } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Modal, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, download, fmtDT, inr, prevMonth, thisMonth } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

export default function Payroll() {
  const [period, setPeriod] = useState(prevMonth());
  const [runs, rRuns] = useLoad<any[]>('/payroll/runs');
  const [run, rRun, runErr] = useLoad<any>(`/payroll/runs/${period}`, [period]);
  const [view, setView] = useState<any>(null); const [lockAsk, setLockAsk] = useState<any>(null);
  const reload = () => { rRuns(); rRun(); };
  const st = run?.run?.status;
  const tot = run?.run?.totals || {};
  const warned = (run?.lines || []).filter((l: any) => l.warnings.length).length;
  return (
    <Shell title="Payroll & Payslips">
      <Page title="Payroll & Salary" sub="Modules 8–9 · calculate → approve (different person) → lock (Super Admin) → payslips published"
        actions={<><select className="inp" value={period} onChange={(e) => setPeriod(e.target.value)}>{[...new Set([thisMonth(), prevMonth(), ...(runs || []).map((r: any) => r.period)])].map((p) => <option key={p}>{p}</option>)}</select>
          {can('payroll.calculate') && st !== 'locked' && <button className="btn" onClick={() => act(() => api('/payroll/runs', { body: { period } }), `Payroll ${period} calculated`, toast, reload)}><Calculator size={16} />{st ? 'Recalculate' : 'Calculate'}</button>}
          {can('payroll.approve') && st === 'calculated' && <button className="btn primary" onClick={() => act(() => api(`/payroll/runs/${period}/approve`, { body: {} }), 'Payroll approved', toast, reload)}><CheckCircle2 size={16} />Approve</button>}
          {can('payroll.lock') && st === 'approved' && <button className="btn primary" onClick={() => (warned ? setLockAsk({ reason: '' }) : act(() => api(`/payroll/runs/${period}/lock`, { body: {} }), 'Locked – payslips published', toast, reload))}><Lock size={16} />Lock & publish</button>}</>}>
        <div className="steps">{['Not calculated', 'Calculated', 'Approved', 'Locked'].map((x, i) => <span key={x} className={`stp ${(['calculated', 'approved', 'locked'].indexOf(st) + 1) >= i ? 'on' : ''}`}>{i + 1}. {x}</span>)}</div>
        {run?.run && <p className="small muted">Calculated {fmtDT(run.run.calculated_at)}{run.run.approved_at ? ` · approved ${fmtDT(run.run.approved_at)}` : ''}{run.run.locked_at ? ` · locked ${fmtDT(run.run.locked_at)}` : ''}</p>}
        {!run?.run && <div className="alert info">{runErr && !runErr.includes('No payroll') ? runErr : `Payroll for ${period} has not been calculated yet.`}</div>}
        {tot.skipped?.length > 0 && <div className="alert warn"><AlertTriangle size={16} />Skipped: {tot.skipped.join(' · ')}</div>}
        {run?.run && <div className="kpis k4"><div className="kpi"><b>{inr(tot.gross)}</b><span className="small muted">Gross ({tot.employees} employees)</span></div><div className="kpi"><b className="ok-t">+{inr(tot.earnings)}</b><span className="small muted">Overtime / holiday duty</span></div>
          <div className="kpi"><b className="bad-t">−{inr(tot.deductions)}</b><span className="small muted">Rule-based deductions</span></div><div className="kpi"><b>{inr(tot.net)}</b><span className="small muted">Net payable · {warned} with warnings</span></div></div>}
        {run?.lines && <Card pad={false}><div className="pad"><Table rows={run.lines} onRow={setView} cols={[{ h: 'Employee', text: (l: any) => l.full_name, render: (l: any) => <><b>{l.full_name}</b><div className="small muted">{l.code} · {l.breakdown.rule}</div></> },
          { h: 'Payable days', right: true, text: (l: any) => `${l.payable_days}/${l.days_in_period}` }, { h: 'Gross', right: true, text: (l: any) => inr(l.gross), sort: (l: any) => l.gross }, { h: 'Earnings', right: true, text: (l: any) => inr(l.earnings) },
          { h: 'Deductions', right: true, text: (l: any) => inr(l.deductions) }, { h: 'Net', right: true, render: (l: any) => <b>{inr(l.net)}</b>, sort: (l: any) => l.net },
          { h: 'Check', render: (l: any) => (l.warnings.length ? <span className="badge warn">{l.warnings.length} warning</span> : <span className="badge ok">OK</span>) },
          ...(st === 'locked' ? [{ h: 'Payslip', nosort: true, render: (l: any) => <button className="btn sm" onClick={(e) => { e.stopPropagation(); download(`/payroll/runs/${period}/payslips/${l.employee_id}/pdf`, `Payslip-${l.code}-${period}.pdf`).catch((x) => toast(x.message, 'bad')); }}><FileDown size={14} />PDF</button> }] : [])]} /></div></Card>}
        {view && <Modal title={`${view.full_name} · ${period}`} wide onClose={() => setView(null)}>
          <p className="small muted">Rule: {view.breakdown.rule} · per day {inr(view.breakdown.perDay)} · late marks {view.breakdown.counts.late} · overtime {Math.round(view.breakdown.counts.overtimeMin / 6) / 10} h</p>
          {view.warnings.map((w: string) => <div key={w} className="alert warn"><AlertTriangle size={16} />{w}</div>)}
          <Table search={false} rows={view.breakdown.lines.map((l: any, i: number) => ({ ...l, id: i }))} empty="No deductions or extra earnings – full salary" cols={[{ h: 'Date', text: (l: any) => l.date || 'Month' }, { h: 'Item', key: 'label' }, { h: 'Why', key: 'detail' }, { h: 'Rule', key: 'rule' },
            { h: 'Amount', right: true, render: (l: any) => <b className={l.kind === 'deduction' ? 'bad-t' : 'ok-t'}>{l.kind === 'deduction' ? '−' : '+'}{inr(l.amount)}</b> }]} />
        </Modal>}
        {lockAsk && <Modal title="Lock with warnings" onClose={() => setLockAsk(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/payroll/runs/${period}/lock`, { body: { acknowledgeWarnings: true, reason: lockAsk.reason } }), 'Locked – payslips published', toast, reload)) setLockAsk(null); }}>Acknowledge & lock</button>}>
          <div className="alert warn">{warned} employee(s) have warnings (missed punches, pending leave or high deductions). Locking is final – no later edits to this month.</div>
          <label className="lbl" htmlFor="lr">Reason / who reviewed</label><input id="lr" className="inp" value={lockAsk.reason} onChange={(e) => setLockAsk({ reason: e.target.value })} />
        </Modal>}
        <Card title="All payroll runs"><Table search={false} rows={runs || []} onRow={(r: any) => setPeriod(r.period)} cols={[{ h: 'Period', key: 'period' }, { h: 'Status', render: (r: any) => <Status s={r.status} /> }, { h: 'Employees', right: true, text: (r: any) => r.totals?.employees ?? '—' }, { h: 'Net', right: true, text: (r: any) => inr(r.totals?.net) }]} /></Card>
      </Page>
    </Shell>
  );
}
