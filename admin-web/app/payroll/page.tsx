'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, Modal, PageHead, Person, Stat, ErrorBox, useLoad, useToast } from '@/components/ui';
import { get, post, download, inr, fmtDT, thisPeriod } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { Breakdown } from '@/components/Breakdown';

function Payroll() {
  const { can } = useApp(); const toast = useToast();
  const runs = useLoad<any[]>('/payroll/runs'); const [sel, setSel] = useState<number | null>(null);
  const runId = sel ?? runs.data?.[0]?.id; const run = useLoad<any>(runId ? `/payroll/runs/${runId}` : null, [runId]);
  const [item, setItem] = useState<number | null>(null); const [err, setErr] = useState<any>(null); const [period, setPeriod] = useState(thisPeriod());
  const act = async (a: string, body?: any) => { setErr(null); try { const r = await post(`/payroll/runs/${runId}/${a}`, body); if (r?.errors?.length) toast(`${r.errors.length} employee(s) could not be calculated – see list`, true); else toast(`Payroll ${a} done`); run.reload(); runs.reload(); } catch (e: any) { if (e.message.includes('acknowledge_warnings') && confirm(e.message + '\n\nI have reviewed the flagged employees. Approve?')) return act(a, { acknowledge_warnings: true }); setErr(e); } };
  const r = run.data; const review = r?.items?.filter((i: any) => i.requires_review).length ?? 0;
  return <>
    <PageHead title="Payroll" sub="One salary engine for every employee: attendance + approved leave + policy → explainable calculation → maker-checker approval → lock & publish payslips">
      <select className="btn" value={runId ?? ''} onChange={e => setSel(Number(e.target.value))}>{runs.data?.map(x => <option key={x.id} value={x.id}>{x.period} – {x.status.replace('_', ' ')}</option>)}</select>
      {can('payroll.run') && <><input type="month" className="btn" value={period} onChange={e => setPeriod(e.target.value)} /><button className="btn primary" onClick={async () => { try { const x = await post('/payroll/runs', { period }); toast(`Payroll ${period} calculated for ${x.employees} employees`); runs.reload(); setSel(x.id); } catch (e) { setErr(e); } }}><I.Calculator size={15} />Run payroll</button></>}
    </PageHead>
    <ErrorBox e={err} />
    {r && <>
      <div className="card card-b mb row wrap" style={{ gap: 16 }}>
        <div><div className="small muted">Period</div><b style={{ fontSize: 18 }}>{r.period}</b></div><Badge s={r.status} />
        <div className="row" style={{ gap: 4 }}>{['draft', 'pending_approval', 'approved', 'locked'].map((s, i) => <span key={s} className="row" style={{ gap: 4 }}>{i > 0 && <I.ChevronRight size={14} className="muted" />}<span className={`badge ${['draft', 'pending_approval', 'approved', 'locked'].indexOf(r.status) >= i ? 'b-green' : 'plain'}`}>{s.replace('_', ' ')}</span></span>)}</div>
        <div className="row right">
          {r.status === 'draft' && can('payroll.run') && <><button className="btn" onClick={() => act('recalculate')}><I.RefreshCw size={14} />Recalculate</button><button className="btn dark" onClick={() => act('submit')}><I.Send size={14} />Submit for approval</button></>}
          {r.status === 'pending_approval' && can('payroll.approve') && <><button className="btn danger" onClick={() => act('reject')}>Send back</button><button className="btn success" onClick={() => act('approve')}><I.Check size={14} />Approve</button></>}
          {r.status === 'approved' && can('payroll.lock') && <button className="btn primary" onClick={() => confirm('Lock payroll? This finalizes salaries, posts ledgers, settles payroll reimbursements and publishes payslips. It cannot be undone.') && act('lock')}><I.Lock size={14} />Lock & publish payslips</button>}
          <button className="btn" onClick={() => download(`/payroll/runs/${r.id}/register.csv`)}><I.Download size={14} />Register</button>
        </div></div>
      <div className="grid g4 mb">
        <Stat icon={<I.Users size={20} />} label="Employees" value={r.employee_count} color="var(--c-secondary)" />
        <Stat icon={<I.TrendingUp size={20} />} label="Gross" value={inr(r.total_gross)} color="var(--c-success)" />
        <Stat icon={<I.TrendingDown size={20} />} label="Deductions" value={inr(r.total_deductions)} color="var(--c-danger)" />
        <Stat icon={<I.Wallet size={20} />} label="Net payout" value={inr(r.total_net)} sub={review ? <span style={{ color: 'var(--c-warning)' }}>⚠ {review} flagged for review</span> : 'No warnings'} />
      </div>
      <div className="card"><DataTable rows={r.items} onRow={x => setItem(x.id)} exportName={`payroll-${r.period}`}
        cols={[{ key: 'name', label: 'Employee', render: x => <Person name={x.name} sub={`${x.employee_code} · ${x.department ?? ''}`} /> },
          { key: 'payable', label: 'Payable days', num: true, render: x => x.days.payable }, { key: 'lop', label: 'LOP days', num: true, render: x => x.days.absent + x.days.unpaid_leave + x.days.missed_punch || '—' },
          { key: 'late', label: 'Late', num: true, render: x => x.days.late_count || '—' }, { key: 'ot', label: 'OT h', num: true, render: x => x.days.overtime_minutes ? Math.round(x.days.overtime_minutes / 6) / 10 : '—' },
          { key: 'gross', label: 'Gross', num: true, render: x => inr(x.gross) }, { key: 'total_deductions', label: 'Deductions', num: true, render: x => inr(x.total_deductions) }, { key: 'net', label: 'Net pay', num: true, render: x => <b>{inr(x.net)}</b> },
          { key: 'requires_review', label: '', render: x => x.requires_review ? <Badge c="b-amber" s="review" /> : null }]} /></div>
      <div className="small muted mt">Prepared by {r.created_by_email} · {r.approved_by_email && `approved by ${r.approved_by_email} ${fmtDT(r.approved_at)} · `}{r.locked_by_email && `locked by ${r.locked_by_email} ${fmtDT(r.locked_at)}`}</div>
    </>}
    {!runs.loading && !runs.data?.length && <div className="card empty">No payroll runs yet. Choose a month and click “Run payroll”.</div>}
    {item && <Breakdown id={item} onClose={() => setItem(null)} />}
  </>;
}
export default function Page() { return <AdminPage><Payroll /></AdminPage>; }
