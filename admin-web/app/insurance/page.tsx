'use client';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, PageHead, Person, Stat, useLoad } from '@/components/ui';
import { fmtDate, inr, fileUrl } from '@/lib/api';
import * as I from 'lucide-react';
import { IncompleteProfiles, InsuranceGuideEditor } from '@/components/InsuranceSelf';

function InsuranceRegister() {
  const policies = useLoad<any[]>('/insurance');
  const missing = useLoad<any[]>('/insurance/missing');
  const rows = policies.data ?? [];
  const active = rows.filter(p => !p.end_date || String(p.end_date).slice(0,10) >= new Date().toISOString().slice(0,10));
  const expired = rows.filter(p => p.end_date && String(p.end_date).slice(0,10) < new Date().toISOString().slice(0,10));
  const due = rows.filter(p => p.premium_status === 'pending' && p.premium_due_date);
  return <>
    <PageHead title="Employee Health Insurance" sub="Company health policies, insured employees and family members, policy documents, premium status and renewal dates." />
    <div className="grid g4 mb">
      <Stat icon={<I.ShieldCheck size={20} />} label="Total policies" value={rows.length} />
      <Stat icon={<I.HeartPulse size={20} />} label="Active policies" value={active.length} color="var(--c-success)" />
      <Stat icon={<I.CalendarClock size={20} />} label="Premium pending" value={due.length} color="var(--c-warning)" />
      <Stat icon={<I.AlertTriangle size={20} />} label="Employees without active cover" value={missing.data?.length ?? '—'} color="var(--c-danger)" />
    </div>
    {missing.data?.length > 0 && <div className="card mb"><div className="card-b"><b>Employees without an active policy</b><div className="small muted mt">Check eligibility and add the policy where applicable.</div><div className="row wrap mt">{missing.data.map((e: any) => <Badge key={e.id} c="b-amber">{e.name} · {e.employee_code}</Badge>)}</div></div></div>}
    <IncompleteProfiles />
    <div className="card mb"><div className="card-b"><b>Policy register</b><div className="small muted">Expired policies: {expired.length} · Covered lives are shown under each policy.</div></div>
      <DataTable rows={rows} loading={policies.loading} exportName="employee-health-insurance"
        cols={[
          { key: 'employee', label: 'Employee', render: r => <Person name={r.employee} sub={r.employee_code} /> },
          { key: 'insurer', label: 'Insurance company', render: r => <div><b>{r.insurer}</b><div className="small muted">{r.plan ?? ''}</div></div> },
          { key: 'policy_no', label: 'Policy number', render: r => <span className="mono">{r.policy_no}</span> },
          { key: 'validity', label: 'Policy validity', render: r => <div>{fmtDate(r.start_date)} – {fmtDate(r.end_date)}<div className="small"><Badge s={r.end_date && String(r.end_date).slice(0,10) < new Date().toISOString().slice(0,10) ? 'expired' : 'active'} /></div></div> },
          { key: 'premium', label: 'Premium', num: true, render: r => <div>{inr(r.premium)}<div className="small muted">Due: {fmtDate(r.premium_due_date)}</div><Badge c={r.premium_status === 'paid' ? 'b-green' : r.premium_status === 'pending' ? 'b-amber' : 'b-gray'}>{r.premium_status ?? 'pending'}</Badge></div> },
          { key: 'members', label: 'Covered members', render: r => <div><b>{r.members}</b><div className="small muted">{(r.covered_members ?? []).map((m: any) => m.name + (m.relation ? ' (' + m.relation + ')' : '')).join(', ')}</div></div> },
          { key: 'file_id', label: 'Policy PDF', render: r => r.file_id ? <a className="btn sm" href={fileUrl(r.file_id)} target="_blank" rel="noreferrer"><I.FileText size={13} />Open PDF</a> : <span className="muted small">Not uploaded</span> }
        ]} />
    </div>
    <div className="mt"><InsuranceGuideEditor /></div>
  </>;
}
export default function Page() { return <AdminPage><InsuranceRegister /></AdminPage>; }
