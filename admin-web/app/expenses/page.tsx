'use client';
import React, { useState } from 'react';
import { Plus, FileDown } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Drawer, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { ClaimDrawer } from '@/components/Claims';
import { api, can, download, fmtD, fmtDT, inr } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const Q: Record<string, string> = { open: 'status=open', payable: 'status=payable', paid: 'status=paid', rejected: 'status=rejected', all: '' };
export default function Expenses() {
  const [tab, setTab] = useState(can('expenses.review') ? 'open' : 'all');
  const [rows, reload] = useLoad<any[]>(Q[tab] !== undefined ? `/expenses/claims?${Q[tab]}` : null, [tab]);
  const [open, setOpen] = useState<number | null>(null);
  const [range, setRange] = useState<any>({ from: '', to: '' });
  const qs = `${range.from ? `from=${range.from}&` : ''}${range.to ? `to=${range.to}` : ''}`;
  const [led] = useLoad<any[]>(tab === 'ledger' ? `/ledgers/employees?${qs}` : null, [tab, qs]);
  const [pled] = useLoad<any[]>(tab === 'projects' ? `/ledgers/projects?${qs}` : null, [tab, qs]);
  const [stmt, setStmt] = useState<any>(null);
  const [cats, rCats] = useLoad<any[]>('/expenses/categories'); const [types] = useLoad<any[]>('/allowances/types');
  const [logs] = useLoad<any[]>(tab === 'worklogs' ? '/work-logs' : null, [tab]);
  const [cat, setCat] = useState<any>(null);
  const sum = (k: string) => (led || []).reduce((s, x) => s + Number(x[k] || 0), 0);
  return (
    <Shell title="Expenses & Ledgers">
      <Page title="Expenses, Bills, Payments & Ledgers" sub="Modules 16–18 · submitted, approved, payable and paid amounts are always kept separate"
        actions={can('ledgers.read') && ['ledger', 'projects'].includes(tab) && <button className="btn" onClick={() => download(`/ledgers/export.csv?type=${tab === 'projects' ? 'projects' : 'employees'}&${qs}`, `${tab}-ledger.csv`).catch((e) => toast(e.message, 'bad'))}><FileDown size={16} />Export CSV</button>}>
        <Tabs value={tab} onChange={setTab} tabs={[...(can('expenses.review') ? [['open', 'To review'], ['payable', 'To pay']] : []), ['paid', 'Paid'], ['rejected', 'Rejected'], ['all', 'All claims'], ['worklogs', 'Work logs'],
          ...(can('ledgers.read') ? [['ledger', 'Employee ledger'], ['projects', 'Project ledger']] : []), ...(can('expenses.config') ? [['categories', 'Categories & limits']] : [])]} />
        {Q[tab] !== undefined && <Card pad={false}><div className="pad"><Table rows={rows || []} onRow={(r: any) => setOpen(r.id)} empty="Nothing here" filters={[{ key: 's', label: 'Status', get: (r: any) => r.status }, { key: 'p', label: 'Project', get: (r: any) => r.project_name || '—' }]} cols={[
          { h: 'Claim', text: (r: any) => r.claim_no || 'draft', render: (r: any) => <><b>{r.claim_no || 'Draft'}</b><div className="small muted">{r.title}</div></> },
          { h: 'Employee', text: (r: any) => r.full_name, render: (r: any) => <>{r.full_name}<div className="small muted">{r.code}</div></> }, { h: 'Project', text: (r: any) => r.project_name || '—' },
          { h: 'Submitted', text: (r: any) => fmtD(r.submitted_at), sort: (r: any) => r.submitted_at || '' }, { h: 'Bills', right: true, key: 'receipts' },
          { h: 'Claimed', right: true, text: (r: any) => inr(r.submitted_amount), sort: (r: any) => Number(r.submitted_amount) }, { h: 'Approved', right: true, text: (r: any) => inr(r.approved_amount) },
          { h: 'Paid', right: true, text: (r: any) => inr(r.paid_amount) }, { h: 'Payable', right: true, render: (r: any) => (Number(r.payable) > 0 ? <b className="bad-t">{inr(r.payable)}</b> : '—'), sort: (r: any) => Number(r.payable) || 0 },
          { h: 'Status', render: (r: any) => <Status s={r.status} />, text: (r: any) => r.status }]} /></div></Card>}
        {tab === 'worklogs' && <Card><Table rows={logs || []} filters={[{ key: 'a', label: 'Activity', get: (l: any) => l.activity.replace(/_/g, ' ') }, { key: 'e', label: 'Employee', get: (l: any) => l.full_name }]} cols={[
          { h: 'Date', text: (l: any) => fmtD(l.log_date), sort: (l: any) => l.log_date }, { h: 'Employee', key: 'full_name' }, { h: 'Activity', text: (l: any) => l.activity.replace(/_/g, ' ') },
          { h: 'Where', text: (l: any) => [l.project_name, l.from_place && `${l.from_place} → ${l.to_place || ''}`].filter(Boolean).join(' · ') || '—' }, { h: 'Km', right: true, text: (l: any) => l.distance_km ?? '—' },
          { h: 'Work done', render: (l: any) => <>{l.description}{l.outcome && <div className="small muted">{l.outcome}</div>}</> }, { h: 'Task', text: (l: any) => l.task_no || '—' }]} /></Card>}
        {['ledger', 'projects'].includes(tab) && <div className="row mb"><label className="small">From <input className="inp sm" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
          <label className="small">To <input className="inp sm" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label></div>}
        {tab === 'ledger' && <>{led && <div className="kpis k4"><div className="kpi"><b>{inr(sum('submitted'))}</b><span className="small muted">Submitted</span></div><div className="kpi"><b>{inr(sum('approved'))}</b><span className="small muted">Approved</span></div>
          <div className="kpi"><b className="ok-t">{inr(sum('paid'))}</b><span className="small muted">Paid</span></div><div className="kpi"><b className="bad-t">{inr(sum('payable'))}</b><span className="small muted">Payable now · advances out {inr(sum('advance_outstanding'))}</span></div></div>}
          <Card pad={false}><div className="pad"><Table rows={(led || []).map((x: any) => ({ ...x, id: x.employee_id }))} onRow={async (x: any) => setStmt({ x, s: await api(`/ledgers/employees/${x.employee_id}`) })} cols={[
            { h: 'Employee', text: (x: any) => `${x.full_name} (${x.code})` }, { h: 'Department', text: (x: any) => x.department || '—' }, ...['submitted', 'in_review', 'approved', 'rejected', 'paid', 'payable', 'advance_outstanding'].map((k) => ({
              h: k.replace('_', ' '), right: true, text: (x: any) => inr(x[k]), sort: (x: any) => Number(x[k]) }))]} /></div></Card></>}
        {tab === 'projects' && <Card pad={false}><div className="pad"><Table rows={(pled || []).map((x: any, i: number) => ({ ...x, id: i }))} filters={[{ key: 'p', label: 'Project', get: (x: any) => x.name || 'No project' }]} cols={[
          { h: 'Project', text: (x: any) => x.name || 'No project' }, { h: 'Category', key: 'category' }, { h: 'Lines', right: true, key: 'items' }, { h: 'Claimed', right: true, text: (x: any) => inr(x.claimed) },
          { h: 'Approved', right: true, text: (x: any) => inr(x.approved), sort: (x: any) => Number(x.approved) }, { h: 'Paid', right: true, text: (x: any) => inr(x.paid_claims) }]} /></div></Card>}
        {tab === 'categories' && <Card right={<button className="btn" onClick={() => setCat({ unit: 'amount', requiresReceipt: true, isActive: true })}><Plus size={16} />Category</button>}>
          <Table search={false} rows={cats || []} onRow={(x: any) => setCat({ id: x.id, code: x.code, name: x.name, unit: x.unit, rate: x.rate ?? '', perClaimLimit: x.per_claim_limit ?? '', requiresReceipt: x.requires_receipt, allowanceTypeId: x.allowance_type_id || '', isActive: x.is_active })}
            cols={[{ h: 'Code', key: 'code' }, { h: 'Name', key: 'name' }, { h: 'Unit', key: 'unit' }, { h: 'Rate', right: true, text: (x: any) => (x.unit === 'amount' ? '—' : inr(x.rate ?? x.allowance_rate)) }, { h: 'Per-claim limit', right: true, text: (x: any) => inr(x.per_claim_limit) },
              { h: 'Bill required', text: (x: any) => (x.requires_receipt ? 'Yes' : 'No') }, { h: 'Allowance', text: (x: any) => x.allowance_name || '—' }, { h: 'Active', text: (x: any) => (x.is_active ? 'Yes' : 'No') }]} /></Card>}
        {open && <ClaimDrawer id={open} onClose={() => setOpen(null)} onChanged={reload} />}
        {stmt && <Drawer title={`${stmt.x.full_name} – statement`} sub={`Company owes employee ${inr(stmt.s.companyOwesEmployee)} · employee owes company ${inr(stmt.s.employeeOwesCompany)}`} onClose={() => setStmt(null)}>
          <Table search={false} pageSize={50} rows={stmt.s.entries.map((e: any, i: number) => ({ ...e, id: i }))} cols={[{ h: 'When', text: (e: any) => fmtDT(e.at) }, { h: 'Entry', text: (e: any) => e.entry.replace(/_/g, ' ') }, { h: 'Ref', key: 'ref' },
            { h: 'Amount', right: true, text: (e: any) => inr(e.amount) }, { h: 'Payable bal.', right: true, text: (e: any) => inr(e.companyOwesEmployee) }, { h: 'Advance bal.', right: true, text: (e: any) => inr(e.employeeOwesCompany) }]} /></Drawer>}
        {cat && <Modal title={cat.id ? `Edit ${cat.code}` : 'New expense category'} onClose={() => setCat(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { code: cat.code, name: cat.name, unit: cat.unit, rate: cat.rate === '' ? null : Number(cat.rate), perClaimLimit: cat.perClaimLimit === '' ? null : Number(cat.perClaimLimit), requiresReceipt: !!cat.requiresReceipt, allowanceTypeId: cat.allowanceTypeId || null, isActive: !!cat.isActive };
          if (await act(() => (cat.id ? api(`/expenses/categories/${cat.id}`, { method: 'PUT', body }) : api('/expenses/categories', { body })), 'Saved', toast, rCats)) setCat(null);
        }}>Save</button>}><Form value={cat} onChange={setCat} fields={[{ k: 'code', label: 'Code', req: true }, { k: 'name', label: 'Name', req: true },
          { k: 'unit', label: 'Claimed as', type: 'select', empty: false, options: [['amount', 'Amount (bill)'], ['km', 'Kilometres'], ['trip', 'Trips']] }, { k: 'rate', label: 'Rate per km / trip ₹', type: 'number' },
          { k: 'allowanceTypeId', label: 'Linked allowance (rate & cap)', type: 'select', num: true, options: (types || []).filter((t: any) => ['per_km', 'per_trip', 'actual_claim'].includes(t.calc_method)).map((t: any) => [t.id, t.name]) },
          { k: 'perClaimLimit', label: 'Per-claim limit ₹ (warning)', type: 'number' }, { k: 'requiresReceipt', label: 'Bill / receipt required', type: 'check' }, { k: 'isActive', label: 'Active', type: 'check' }]} /></Modal>}
      </Page>
    </Shell>
  );
}
