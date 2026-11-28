'use client';
import { useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { ExpenseDetail } from '@/components/ExpenseDetail';
import { Badge, PageHead, Person, Tabs, useLoad } from '@/components/ui';
import { inr, fmtDate } from '@/lib/api';

function Reimb() {
  const [tab, setTab] = useState('due'); const [open, setOpen] = useState<number | null>(null);
  const q = useLoad<any[]>(tab === 'due' ? '/expenses?status=approved' : tab === 'partial' ? '/expenses?status=payment_processing' : '/expenses?status=paid', [tab]);
  return <>
    <PageHead title="Reimbursement Management" sub="Approved, payable and paid amounts are tracked separately. Payroll-settled claims are paid only once, at payroll lock." />
    <Tabs tabs={[['due', 'Due for payment'], ['partial', 'Partially paid'], ['paid', 'Paid']]} value={tab} onChange={setTab} />
    <div className="card"><DataTable rows={q.data} loading={q.loading} onRow={r => setOpen(r.id)} exportName={`reimbursements-${tab}`}
      cols={[{ key: 'claim_no', label: 'Claim', render: r => <span className="mono">{r.claim_no}</span> }, { key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={r.employee_code} /> }, { key: 'category', label: 'Category' }, { key: 'expense_date', label: 'Date', render: r => fmtDate(r.expense_date) },
        { key: 'pay_via', label: 'Settle via', render: r => <Badge c={r.pay_via === 'payroll' ? 'b-blue' : 'b-navy'}>{r.pay_via}</Badge> }, { key: 'approved_amount', label: 'Approved', num: true, render: r => inr(r.approved_amount) }, { key: 'paid_amount', label: 'Paid', num: true, render: r => inr(r.paid_amount) }, { key: 'payable', label: 'Payable', num: true, render: r => <b>{inr(r.approved_amount - r.paid_amount)}</b> }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }]} /></div>
    {open && <ExpenseDetail id={open} onClose={() => setOpen(null)} onChanged={q.reload} />}
  </>;
}
export default function Page() { return <AdminPage><Reimb /></AdminPage>; }
