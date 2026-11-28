'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { ResourceTable } from '@/components/ResourcePage';
import { ExpenseDetail } from '@/components/ExpenseDetail';
import { Badge, PageHead, Person, Tabs, Stat, useLoad } from '@/components/ui';
import { download, inr, fmtDate } from '@/lib/api';

function Expenses() {
  const [tab, setTab] = useState('claims'); const [status, setStatus] = useState(''); const [open, setOpen] = useState<number | null>(null);
  const { data, reload, loading } = useLoad<any[]>(tab === 'claims' ? `/expenses${status ? '?status=' + status : ''}` : null, [status, tab]);
  const all = data ?? []; const sum = (f: (x: any) => boolean, k: string) => all.filter(f).reduce((a, x) => a + Number(x[k] ?? 0), 0);
  return <>
    <PageHead title="Expense Claims & Work Bills" sub="Employees capture bills with the mobile camera; reviewers see the original receipt, approve a verified amount, and accounts records payment"><button className="btn" onClick={() => download('/expenses-export.csv')}><I.Download size={15} />Export</button></PageHead>
    <Tabs tabs={[['claims', 'Claims'], ['categories', 'Expense categories']]} value={tab} onChange={setTab} />
    {tab === 'claims' && <><div className="grid g4 mb">
      <Stat icon={<I.FileClock size={20} />} label="Awaiting review" value={inr(sum(x => ['submitted', 'under_review'].includes(x.status), 'submitted_amount'))} color="var(--c-warning)" />
      <Stat icon={<I.BadgeCheck size={20} />} label="Approved (verified)" value={inr(sum(x => ['approved', 'payment_processing', 'paid'].includes(x.status), 'approved_amount'))} color="var(--c-success)" />
      <Stat icon={<I.Wallet size={20} />} label="Payable" value={inr(all.filter(x => ['approved', 'payment_processing'].includes(x.status)).reduce((a, x) => a + x.approved_amount - x.paid_amount, 0))} />
      <Stat icon={<I.CircleCheckBig size={20} />} label="Paid" value={inr(sum(() => true, 'paid_amount'))} color="var(--c-secondary)" /></div>
      <div className="card"><DataTable rows={data} loading={loading} onRow={r => setOpen(r.id)} exportName="expense-claims"
        filters={<select value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option>{['submitted', 'under_review', 'info_requested', 'approved', 'payment_processing', 'paid', 'rejected'].map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select>}
        cols={[{ key: 'claim_no', label: 'Claim', render: r => <span className="mono">{r.claim_no}</span> }, { key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={r.employee_code} /> }, { key: 'category', label: 'Category', render: r => <Badge c="b-navy">{r.category}</Badge> },
          { key: 'purpose', label: 'Purpose', render: r => <div><div>{r.purpose}</div><div className="small muted">{r.project ?? ''}{r.site ? ` / ${r.site}` : ''}</div></div> }, { key: 'expense_date', label: 'Date', render: r => fmtDate(r.expense_date) },
          { key: 'attachments', label: 'Bills', num: true, render: r => <span className="row" style={{ justifyContent: 'flex-end', gap: 4 }}><I.Paperclip size={13} />{r.attachments}</span> },
          { key: 'submitted_amount', label: 'Submitted', num: true, render: r => inr(r.submitted_amount) }, { key: 'approved_amount', label: 'Approved', num: true, render: r => inr(r.approved_amount) }, { key: 'paid_amount', label: 'Paid', num: true, render: r => inr(r.paid_amount) }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }]} /></div></>}
    {tab === 'categories' && <ResourceTable resource="expense_categories" title="Category" writePerm={['expenses.review']} defaults={{ requires_receipt: true, is_active: true }} cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Category', render: r => <b>{r.name}</b> }, { key: 'max_amount', label: 'Max per claim', num: true, render: r => inr(r.max_amount) }, { key: 'requires_receipt', label: 'Receipt', render: r => r.requires_receipt ? 'Required' : 'Optional' }]}
      fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'max_amount', label: 'Max amount per claim (₹)', type: 'number' }, { name: 'requires_receipt', label: 'Receipt required', type: 'bool' }, { name: 'is_active', label: 'Active', type: 'bool' }]} />}
    {open && <ExpenseDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />}
  </>;
}
export default function Page() { return <AdminPage><Expenses /></AdminPage>; }
