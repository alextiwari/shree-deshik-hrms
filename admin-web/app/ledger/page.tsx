'use client';
import { useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, Modal, PageHead, Person, Tabs, useLoad } from '@/components/ui';
import { get, inr, fmtDate } from '@/lib/api';

function LedgerView({ data }: { data: any }) {
  return <><div className="row wrap mb">{Object.entries(data.totals).map(([k, v]) => <Badge key={k} c="b-navy">{k.replace(/_/g, ' ')}: {inr(v)}</Badge>)}</div>
    <DataTable rows={data.entries} search={false} cols={[{ key: 'entry_date', label: 'Date', render: r => fmtDate(r.entry_date) }, { key: 'entry_kind', label: 'Entry', render: r => <Badge c="plain">{r.entry_kind.replace(/_/g, ' ')}</Badge> }, { key: 'narration', label: 'Narration' }, { key: 'employee_name', label: 'Employee' }, { key: 'credit', label: 'Credit (due to emp.)', num: true, render: r => r.credit ? inr(r.credit) : '' }, { key: 'debit', label: 'Debit (paid)', num: true, render: r => r.debit ? inr(r.debit) : '' }, { key: 'balance', label: 'Running', num: true, render: r => inr(r.balance) }]} /></>;
}
function Ledger() {
  const [tab, setTab] = useState('employees'); const emp = useLoad<any[]>('/ledger/summary'); const proj = useLoad<any[]>('/ledger/projects'); const [open, setOpen] = useState<any>(null);
  return <>
    <PageHead title="Financial Ledgers" sub="Employee-wise and project-wise ledgers. One entry per business event — duplicates are blocked by the database." />
    <Tabs tabs={[['employees', 'Employee ledger'], ['projects', 'Project ledger']]} value={tab} onChange={setTab} />
    {tab === 'employees' && <div className="card"><DataTable rows={emp.data} onRow={async r => setOpen({ title: r.name, data: await get(`/ledger/employee/${r.employee_id}`) })} exportName="employee-ledger"
      cols={[{ key: 'name', label: 'Employee', render: r => <Person name={r.name} sub={r.employee_code} /> }, { key: 'approved', label: 'Expenses approved', num: true, render: r => inr(r.approved) }, { key: 'paid', label: 'Reimbursed', num: true, render: r => inr(r.paid) }, { key: 'outstanding', label: 'Outstanding', num: true, render: r => <b style={{ color: r.outstanding > 0 ? 'var(--c-warning)' : undefined }}>{inr(r.outstanding)}</b> }, { key: 'salary_paid', label: 'Net salary posted', num: true, render: r => inr(r.salary_paid) }]} /></div>}
    {tab === 'projects' && <div className="card"><DataTable rows={proj.data} onRow={async r => setOpen({ title: r.name, data: await get(`/ledger/project/${r.id}`) })} exportName="project-ledger"
      cols={[{ key: 'name', label: 'Project', render: r => <b>{r.name}</b> }, { key: 'pending', label: 'Pending claims', num: true, render: r => inr(r.pending) }, { key: 'approved_expenses', label: 'Approved expenses', num: true, render: r => inr(r.approved_expenses) }, { key: 'paid', label: 'Paid', num: true, render: r => inr(r.paid) }, { key: 'budget', label: 'Budget', num: true, render: r => inr(r.budget) }, { key: 'use', label: 'Used', num: true, render: r => r.budget ? `${(r.approved_expenses / r.budget * 100).toFixed(3)}%` : '—' }]} /></div>}
    {open && <Modal size="xl" title={`Ledger – ${open.title}`} onClose={() => setOpen(null)}><LedgerView data={open.data} /></Modal>}
  </>;
}
export default function Page() { return <AdminPage><Ledger /></AdminPage>; }
