'use client';
import { SampleBtn } from '@/components/Sample';
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { FormFields, FieldDef } from '@/components/Form';
import { AttendanceCalendar } from '@/components/Calendar';
import { Badge, Modal, PageHead, Person, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { get, post, patch, upload, download, fmtDate, inr, thisPeriod, fileUrl, apiBase, token } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { FamilyInsurance, InsuranceImport } from '@/components/FamilyInsurance';
import { EmployeeFile } from '@/components/EmployeeFile';

const PROFILE: FieldDef[] = [
  { name: 'first_name', label: 'First name', required: true }, { name: 'last_name', label: 'Last name' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'phone', label: 'Mobile' },
  { name: 'date_of_birth', label: 'Date of birth', type: 'date' }, { name: 'gender', label: 'Gender', type: 'select', options: [['male', 'Male'], ['female', 'Female'], ['other', 'Other']] },
  { name: 'joining_date', label: 'Joining date', type: 'date', required: true }, { name: 'employment_type', label: 'Employment type', type: 'select', options: [['full_time', 'Full time'], ['part_time', 'Part time'], ['contract', 'Contract'], ['intern', 'Intern'], ['consultant', 'Consultant'], ['daily_wage', 'Daily wage']] },
  { name: 'status', label: 'Status', type: 'select', options: [['onboarding', 'Onboarding'], ['active', 'Active'], ['on_notice', 'On notice'], ['suspended', 'Suspended'], ['exited', 'Exited']] },
  { name: 'address', label: 'Address', type: 'textarea' }, { name: 'emergency_contact_name', label: 'Emergency contact' }, { name: 'emergency_contact_phone', label: 'Emergency phone' },
];
const ORG: FieldDef[] = [
  { name: 'department_id', label: 'Department', type: 'select', source: '/m/departments' }, { name: 'designation_id', label: 'Designation', type: 'select', source: '/m/designations' },
  { name: 'project_id', label: 'Project', type: 'select', source: '/m/projects' }, { name: 'site_id', label: 'Site', type: 'select', source: '/m/sites' },
  { name: 'reporting_manager_id', label: 'Reporting manager', type: 'select', source: '/employees', sourceLabel: e => `${e.full_name} (${e.employee_code})` }, { name: 'senior_id', label: 'Senior', type: 'select', source: '/employees', sourceLabel: e => `${e.full_name} (${e.employee_code})` },
];
const WORK: FieldDef[] = [
  { name: 'shift_id', label: 'Shift', type: 'select', source: '/m/shifts', hint: 'Start/end time, break and grace come from the shift' },
  { name: 'attendance_policy_key', label: 'Attendance policy key', hint: 'Blank = "default". Versioned rules in Salary & Attendance Rules' },
  { name: 'daily_hours', label: 'Daily hours (override)', type: 'number', step: '0.25', hint: 'Employee-specific requirement; blank = from shift' }, { name: 'weekly_hours', label: 'Weekly hours', type: 'number', step: '0.5' }, { name: 'monthly_hours', label: 'Monthly hours', type: 'number' },
  { name: 'weekly_off_days', label: 'Weekly off days (individual)', type: 'days', full: true },
  { name: 'selfie_mode', label: 'Punch selfie', type: 'select', options: [['', 'Follow group / company rule'], ['required', 'Required'], ['optional', 'Optional'], ['off', 'Off (no camera)']], hint: 'Group rules: System Settings → Selfie rules' },
  { name: 'staff_category', label: 'Staff category (leave approval chain)', type: 'select', options: [['office_staff', 'Office Staff'], ['site_engineer', 'Site Engineer'], ['site_supervisor', 'Site Supervisor'], ['site_labour', 'Site Labour Staff'], ['senior_management', 'Senior Management']] }, { name: 'leave_eligible', label: 'Eligible for paid leave', type: 'bool' },
  { name: 'attendance_exempt', label: 'No attendance needed (owner / director)', type: 'bool', hint: 'Not counted as absent; not in daily reports' },
];
const SALARY: FieldDef[] = [
  { name: 'salary_basis', label: 'Salary basis', type: 'select', options: [['monthly', 'Monthly'], ['daily', 'Daily rate'], ['hourly', 'Hourly rate']] },
  { name: 'monthly_salary', label: 'Monthly salary (₹)', type: 'number', showIf: v => (v.salary_basis ?? 'monthly') === 'monthly' }, { name: 'daily_rate', label: 'Daily rate (₹)', type: 'number', showIf: v => v.salary_basis === 'daily' }, { name: 'hourly_rate', label: 'Hourly rate (₹)', type: 'number', showIf: v => v.salary_basis === 'hourly' },
  { name: 'salary_policy_key', label: 'Salary policy key', hint: 'Blank = "default"' }, { name: 'salary_change_reason', label: 'Reason for salary change', required: true, full: true, hint: 'Mandatory & audited for any salary change' },
];
const BANK: FieldDef[] = [{ name: 'bank_name', label: 'Bank name' }, { name: 'uan', label: 'PF UAN' }, { name: 'esic_ip', label: 'ESIC IP number' }, { name: 'ifsc', label: 'IFSC' }, { name: 'bank_account', label: 'Account number', hint: 'Stored encrypted (AES-256-GCM)' }, { name: 'pan', label: 'PAN' }, { name: 'aadhaar', label: 'Aadhaar' }];

function Detail({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const { can } = useApp(); const toast = useToast();
  const [tab, setTab] = useState('profile'); const [v, setV] = useState<any>(null); const [orig, setOrig] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const [period, setPeriod] = useState(thisPeriod()); const [cal, setCal] = useState<any>(null);
  const docs = useLoad<any[]>(tab === 'docs' ? `/employees/${id}/documents` : null, [tab]);
  const transfers = useLoad<any[]>(tab === 'org' ? `/employees/${id}/transfers` : null, [tab]);
  const assets = useLoad<any[]>(tab === 'assets' ? `/m/assets?current_employee_id=${id}` : null, [tab]);
  useEffect(() => { get(`/employees/${id}`).then(e => { setV(e); setOrig(e); }); }, [id]);
  useEffect(() => { if (tab === 'attendance') { setCal(null); get(`/attendance/monthly?period=${period}&employee_id=${id}`).then(setCal); } }, [tab, period, id]);
  if (!v) return <Modal title="Employee" onClose={onClose}><div className="empty">Loading…</div></Modal>;
  const save = async () => {
    setErr(null); const changed: any = {};
    for (const k of Object.keys(v)) if (JSON.stringify(v[k]) !== JSON.stringify(orig[k])) changed[k] = v[k];
    for (const k of ['bank_account', 'pan', 'aadhaar']) if (changed[k]?.includes('•')) delete changed[k];
    if (!Object.keys(changed).length) return toast('No changes');
    try { const r = await patch(`/employees/${id}`, changed); setOrig({ ...orig, ...r }); setV({ ...v, ...r, salary_change_reason: '' }); toast('Employee updated'); onSaved(); } catch (e) { setErr(e); }
  };
  const tabs: [string, string][] = [['profile', 'Profile'], ['org', 'Organisation'], ['work', 'Hours & Shift'], ...(can('salary.edit', 'payroll.run') ? [['salary', 'Salary'] as [string, string]] : []), ['bank', 'Bank & IDs'], ['family', 'Family & Insurance'], ['attendance', 'Attendance'], ['assets', 'Assets'], ['docs', 'Documents'], ['letters', 'Letters'], ...(can('hr.lifecycle', 'employees.write') ? [['file', 'Employee file'] as [string, string]] : [])];
  const editable = ['profile', 'org', 'work', 'salary', 'bank'].includes(tab) && can('employees.write');
  return <Modal size="xl" title={<span className="row"><Person name={`${v.first_name} ${v.last_name ?? ''}`} sub={`${v.employee_code} · ${v.designation ?? 'No designation'} · ${v.department ?? ''}`} /><Badge s={v.status} /></span>} onClose={onClose}
    footer={editable ? <><button className="btn" onClick={onClose}>Close</button><button className="btn primary" onClick={save}>Save changes</button></> : undefined}>
    <Tabs tabs={tabs} value={tab} onChange={setTab} /><ErrorBox e={err} />
    {tab === 'profile' && <FormFields fields={PROFILE} value={v} onChange={setV} />}
    {tab === 'org' && <><FormFields fields={ORG} value={v} onChange={setV} /><h3 className="mt mb">Transfer history</h3>
      <DataTable search={false} rows={transfers.data} cols={[{ key: 'effective_date', label: 'Effective', render: r => fmtDate(r.effective_date) }, { key: 'reason', label: 'Reason' }, { key: 'from_site_id', label: 'Site', render: r => `${r.from_site_id ?? '—'} → ${r.to_site_id ?? '—'}` }]} empty="No transfers" /></>}
    {tab === 'work' && <><div className="note mb">No fixed 8-hour rule: each employee’s requirement comes from the policy, their own daily hours, or their shift — in that order.</div><FormFields fields={WORK} value={v} onChange={setV} /></>}
    {tab === 'salary' && <><div className="warn mb">Salary changes require <b>salary.edit</b> permission and a reason; every change is written to the audit log with before/after values.</div><FormFields fields={SALARY} value={v} onChange={setV} /></>}
    {tab === 'bank' && <><div className="note mb">Sensitive identifiers are encrypted at rest and masked for roles without <b>employees.sensitive</b>.</div><FormFields fields={BANK} value={v} onChange={setV} /></>}
    {tab === 'attendance' && <><div className="row mb"><input type="month" value={period} onChange={e => setPeriod(e.target.value)} className="btn" /></div><AttendanceCalendar data={cal} /></>}
    {tab === 'assets' && <DataTable search={false} rows={assets.data} cols={[{ key: 'asset_code', label: 'Code' }, { key: 'name', label: 'Asset' }, { key: 'category_name', label: 'Category' }, { key: 'serial_no', label: 'Serial / IMEI', render: r => r.serial_no ?? r.imei }, { key: 'condition', label: 'Condition', render: r => <Badge s={r.condition} /> }]} empty="No assets issued" />}
    {tab === 'docs' && <><div className="row mb"><label className="btn sm"><I.Upload size={13} />Upload document<input type="file" hidden accept=".pdf,image/*" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; const t = prompt('Document type (e.g. Aadhaar, PAN, Offer letter)'); if (!t) return; try { await upload(`/employees/${id}/documents`, f, { doc_type: t }); toast('Uploaded'); docs.reload(); } catch (er: any) { toast(er.message, true); } }} /></label></div>
      <DataTable search={false} rows={docs.data} cols={[{ key: 'doc_type', label: 'Type' }, { key: 'original_name', label: 'File' }, { key: 'expiry_date', label: 'Expiry', render: r => fmtDate(r.expiry_date) }, { key: 'status', label: 'Status', render: r => <Badge s={r.status === 'verified' ? 'approved' : r.status === 'rejected' ? 'rejected' : 'pending'}>{r.status}{r.remarks ? ` – ${r.remarks}` : ''}</Badge> },
        { key: 'x', label: '', render: r => <div className="row" style={{ gap: 6 }}><a className="btn sm" href={fileUrl(r.file_id)} target="_blank" rel="noreferrer"><I.Eye size={13} />View</a>
          {r.status !== 'verified' && <button className="btn sm primary" onClick={async () => { await post(`/employees/${id}/documents/${r.id}/verify`, { status: 'verified' }); toast('Verified ✓'); docs.reload(); }}><I.Check size={13} />Verify</button>}
          {r.status !== 'rejected' && <button className="btn sm" onClick={async () => { const why = prompt('Reason (employee will see this)', 'Photo not clear – upload again'); if (why == null) return; await post(`/employees/${id}/documents/${r.id}/verify`, { status: 'rejected', remarks: why }); toast('Rejected'); docs.reload(); }}><I.X size={13} />Reject</button>}</div> }]} empty="No documents" /></>}
    {tab === 'file' && <EmployeeFile id={id} />}
    {tab === 'family' && <FamilyInsurance id={id} canWrite={can('employees.write')} />}
    {tab === 'letters' && <><div className="note mb">Letters print on the company letterhead with this employee’s details. Signatory & address: Settings → Security.</div>
      <div className="grid g3">{([['offer', 'Offer letter', I.Mail], ['appointment', 'Appointment letter', I.FileSignature], ['salary', 'Salary certificate', I.IndianRupee], ['experience', 'Experience certificate', I.Award], ['relieving', 'Relieving letter', I.LogOut]] as [string, string, any][]).map(([k, l, Ico]) =>
        <a key={k} className="card" style={{ padding: 16, display: 'flex', gap: 10, alignItems: 'center' }} target="_blank" rel="noreferrer" href={`${apiBase()}/employees/${id}/letter/${k}?access_token=${encodeURIComponent(token() || '')}`}><Ico size={20} color="var(--c-primary)" /><b>{l}</b><I.ExternalLink size={14} className="right muted" /></a>)}</div></>}
  </Modal>;
}

function NewEmployee({ onClose, onSaved }: any) {
  const { can } = useApp(); const [v, setV] = useState<any>({ joining_date: new Date().toISOString().slice(0, 10), employment_type: 'full_time', status: 'active', weekly_off_days: [0], create_login: true, role_key: 'employee' });
  const [err, setErr] = useState<any>(null); const [done, setDone] = useState<any>(null);
  const save = async () => { setErr(null); try { const p = { ...v }; if (!can('salary.edit')) { delete p.monthly_salary; delete p.salary_basis; } setDone(await post('/employees', p)); onSaved(); } catch (e) { setErr(e); } };
  if (done) return <Modal title="Employee created" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
    <p>Employee ID <b className="mono">{done.employee_code}</b> created.</p>
    {done.account && <div className="warn"><b>One-time login details</b> — share securely; the employee must change the password at first login.<div className="dl mt"><dt>Login</dt><dd>{done.account.login} or {done.account.employee_id_login}</dd><dt>Temporary password</dt><dd className="mono">{done.account.temporary_password}</dd></div></div>}
  </Modal>;
  return <Modal size="lg" title="Add employee" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Create employee</button></>}>
    <ErrorBox e={err} /><p className="muted small" style={{ marginTop: 0 }}>Employee ID (SDI-xxxx) is generated automatically. Leave balances are allocated from leave-type quotas.</p>
    <FormFields fields={[...PROFILE.slice(0, 9), ...ORG, ...WORK.slice(0, 1), WORK[5], ...(can('salary.edit') ? [SALARY[0], { ...SALARY[1], showIf: undefined }] : [])]} value={v} onChange={setV} />
    <div className="form mt"><FormFields fields={[{ name: 'create_login', label: 'Create app login (needs email)', type: 'bool' }, ...(can('roles.manage') ? [{ name: 'role_key', label: 'Role', type: 'select' as const, options: [['employee', 'Employee'], ['admin', 'Admin (all rights)'], ['founder', 'Founder'], ['director', 'Director'], ['site_manager', 'Site Manager / Supervisor'], ['department_head', 'Department Head'], ['accountant', 'Accountant'], ['hr_manager', 'HR Manager'], ['super_admin', 'Super Admin']] as [any, string][] }] : [])]} value={v} onChange={setV} /></div>
  </Modal>;
}

function Employees() {
  const { can } = useApp(); const toast = useToast();
  const [filters, setFilters] = useState<any>({ status: 'active' }); const qs = new URLSearchParams(Object.entries(filters).filter(([, x]) => x) as any).toString();
  const { data, reload, loading } = useLoad<any[]>(`/employees?${qs}`, [qs]);
  const [open, setOpen] = useState<number | null>(null); const [creating, setCreating] = useState(false); const [ins, setIns] = useState(false);
  const depts = useLoad<any[]>('/m/departments'); const sites = useLoad<any[]>('/m/sites');
  useEffect(() => { const p = new URLSearchParams(location.search); if (p.get('new')) setCreating(true); if (p.get('q')) setFilters((f: any) => ({ ...f, search: p.get('q') })); }, []);
  return <>
    <PageHead title="Employees" sub="Master records, organisation, hours, salary structure and self-service access">
      <button className="btn" onClick={() => download('/employees-export.xlsx')}><I.FileSpreadsheet size={15} />Export Excel</button>
      {can('employees.write') && <SampleBtn kind="employees" />}
      {can('employees.write') && <label className="btn"><I.Upload size={15} />Import Excel<input hidden type="file" accept=".xlsx" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { const r = await upload('/employees-import', f); toast(`Imported ${r.imported}, failed ${r.failed}`); reload(); } catch (er: any) { toast(er.message, true); } }} /></label>}
      {can('employees.write') && <button className="btn" onClick={() => setIns(true)}><I.HeartPulse size={15} />Insurance & family import</button>}
      {can('employees.write') && <button className="btn primary" onClick={() => setCreating(true)}><I.UserPlus size={15} />Add employee</button>}
    </PageHead>
    <div className="card"><DataTable rows={data} loading={loading} onRow={r => setOpen(r.id)} exportName="employees"
      filters={<>
        <select value={filters.department_id ?? ''} onChange={e => setFilters({ ...filters, department_id: e.target.value })}><option value="">All departments</option>{depts.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <select value={filters.site_id ?? ''} onChange={e => setFilters({ ...filters, site_id: e.target.value })}><option value="">All sites</option>{sites.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <select value={filters.status ?? ''} onChange={e => setFilters({ ...filters, status: e.target.value })}><option value="">All statuses</option>{['active', 'onboarding', 'on_notice', 'suspended', 'exited'].map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></>}
      cols={[
        { key: 'full_name', label: 'Employee', render: r => <Person name={r.full_name} photo={r.photo_file_id} sub={`${r.employee_code} · ${r.phone ?? r.email ?? ''}`} /> },
        { key: 'designation', label: 'Designation', render: r => <div><div>{r.designation ?? '—'}</div><div className="small muted">{r.department}</div></div> },
        { key: 'site', label: 'Project / Site', render: r => <div><div>{r.site ?? '—'}</div><div className="small muted">{r.project}</div></div> },
        { key: 'shift', label: 'Shift', render: r => <span className="small">{r.shift ?? <span className="muted">Not set</span>}</span> },
        { key: 'manager_name', label: 'Reports to' },
        { key: 'role', label: 'App role', render: r => r.role ? <Badge c="b-navy" s={r.role} /> : <span className="muted small">no login</span> },
        { key: 'gps_consent_at', label: 'GPS consent', render: r => r.gps_consent_at && !r.gps_consent_revoked_at ? <Badge c="b-green">granted</Badge> : <Badge c="plain">not given</Badge> },
        { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> },
      ]} /></div>
    {open && <Detail id={open} onClose={() => setOpen(null)} onSaved={reload} />}
    {creating && <NewEmployee onClose={() => setCreating(false)} onSaved={reload} />}
    {ins && <InsuranceImport onClose={() => setIns(false)} onDone={reload} />}
  </>;
}
export default function Page() { return <AdminPage><Employees /></AdminPage>; }
