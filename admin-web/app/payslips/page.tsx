'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, PageHead, Person, useLoad } from '@/components/ui';
import { download, inr, fmtDT } from '@/lib/api';
import { Breakdown } from '@/components/Breakdown';

function Slips() {
  const runs = useLoad<any[]>('/payroll/runs'); const locked = (runs.data ?? []).filter(r => r.status === 'locked');
  const [sel, setSel] = useState<number | null>(null); const id = sel ?? locked[0]?.id; const run = useLoad<any>(id ? `/payroll/runs/${id}` : null, [id]); const [item, setItem] = useState<number | null>(null);
  return <>
    <PageHead title="Salary Slip Management" sub="Payslips are published only after payroll is locked; employees download them anytime from the app">
      <select className="btn" value={id ?? ''} onChange={e => setSel(Number(e.target.value))}>{locked.map(r => <option key={r.id} value={r.id}>{r.period}</option>)}</select></PageHead>
    {!locked.length ? <div className="card empty">No finalized payroll yet.</div> : run.data && <div className="card">
      <div className="card-h"><Badge s="locked" /><span className="muted small">Published {fmtDT(run.data.locked_at)} · {run.data.items.length} payslips visible to employees</span></div>
      <DataTable rows={run.data.items} onRow={r => setItem(r.id)} exportName={`payslips-${run.data.period}`} cols={[{ key: 'name', label: 'Employee', render: r => <Person name={r.name} sub={r.employee_code} /> }, { key: 'department', label: 'Department' }, { key: 'gross', label: 'Gross', num: true, render: r => inr(r.gross) }, { key: 'total_deductions', label: 'Deductions', num: true, render: r => inr(r.total_deductions) }, { key: 'net', label: 'Net', num: true, render: r => <b>{inr(r.net)}</b> }, { key: 'dl', label: '', sort: false, render: r => <button className="btn sm" onClick={e => { e.stopPropagation(); download(`/payslips/${r.id}.pdf`); }}><I.Download size={13} />PDF</button> }]} /></div>}
    {item && <Breakdown id={item} onClose={() => setItem(null)} />}
  </>;
}
export default function Page() { return <AdminPage><Slips /></AdminPage>; }
