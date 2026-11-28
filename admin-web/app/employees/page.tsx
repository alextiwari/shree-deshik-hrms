'use client';
import React, { useState } from 'react';
import { Plus, Upload, Download } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Modal, Form, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, download, fmtD, inr, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const toForm = (e: any) => ({ id: e.id, code: e.code, fullName: e.full_name, mobile: e.mobile, email: e.email || '', joiningDate: e.joining_date, employmentType: e.employment_type, status: e.status,
  departmentId: e.department_id || '', designationId: e.designation_id || '', reportingManagerId: e.reporting_manager_id || '', projectId: e.project_id || '', siteId: e.site_id || '',
  grossSalary: e.gross_salary ?? '', bankName: e.bank_name || '', ifsc: e.ifsc || '', emergencyContact: e.emergency_contact || '', address: e.address || '' });
const clean = (f: any) => { const o: any = {}; for (const [k, v] of Object.entries(f)) if (!['id', 'code'].includes(k) && v !== '' && v != null) o[k] = v; return o; };

export default function Employees() {
  const [q, setQ] = useState('');
  const [list, reload, err] = useLoad<any>(`/employees?pageSize=200${q ? `&q=${encodeURIComponent(q)}` : ''}`, [q]);
  const [lk] = useLoad<any>('/departments'); const [dg] = useLoad<any>('/designations'); const [pr] = useLoad<any>('/projects'); const [st] = useLoad<any>('/sites');
  const [edit, setEdit] = useState<any>(null); const [view, setView] = useState<any>(null); const [imp, setImp] = useState<string | null>(null);
  const salary = can('employees.salary.write');
  const fields = [
    { k: 'fullName', label: 'Full name', req: true }, { k: 'mobile', label: 'Mobile', req: true }, { k: 'email', label: 'Email', type: 'email' },
    { k: 'joiningDate', label: 'Joining date', type: 'date', req: true }, { k: 'employmentType', label: 'Employment type', type: 'select', options: ['Permanent', 'Contract', 'Part-time', 'Probation', 'Daily wage', 'Intern'] },
    { k: 'status', label: 'Status', type: 'select', options: ['Active', 'Notice period', 'Inactive', 'Exited'] },
    { k: 'departmentId', label: 'Department', type: 'select', num: true, options: (lk || []).map((d: any) => [d.id, d.name]) },
    { k: 'designationId', label: 'Designation', type: 'select', num: true, options: (dg || []).map((d: any) => [d.id, d.name]) },
    { k: 'reportingManagerId', label: 'Reporting manager', type: 'select', num: true, options: (list?.rows || []).filter((e: any) => e.id !== edit?.id).map((e: any) => [e.id, `${e.full_name} (${e.code})`]) },
    { k: 'projectId', label: 'Project', type: 'select', num: true, options: (pr || []).map((p: any) => [p.id, p.name]) },
    { k: 'siteId', label: 'Site', type: 'select', num: true, options: (st || []).map((p: any) => [p.id, p.name]) },
    ...(salary ? [{ k: 'grossSalary', label: 'Monthly gross salary (₹)', type: 'number' }, { k: 'bankName', label: 'Bank name' }, { k: 'bankAccount', label: 'Bank account (stored encrypted)', hint: edit?.id ? 'Leave blank to keep the current one' : '' },
      { k: 'ifsc', label: 'IFSC' }, { k: 'pan', label: 'PAN (stored encrypted)', hint: edit?.id ? 'Leave blank to keep' : '' }] : []),
    { k: 'emergencyContact', label: 'Emergency contact' }, { k: 'address', label: 'Address', full: true }, ...(edit?.id ? [{ k: 'transferReason', label: 'Reason for transfer / change (optional)', full: true }] : []),
  ];
  async function save() {
    const body = clean(edit);
    if (await act(() => (edit.id ? api(`/employees/${edit.id}`, { method: 'PATCH', body }) : api('/employees', { body })), edit.id ? 'Employee updated' : 'Employee created – ID generated', toast, reload)) setEdit(null);
  }
  async function doImport() {
    const rows = (imp || '').trim().split('\n').slice(1).filter(Boolean).map((l) => { const [fullName, mobile, joiningDate, employmentType] = l.split(/,|\t/).map((x) => x.trim()); return { fullName, mobile, joiningDate, employmentType: employmentType || 'Permanent' }; });
    if (await act(() => api('/employees/import', { body: { rows } }), `${rows.length} employees imported`, toast, reload)) setImp(null);
  }
  return (
    <Shell title="Employees">
      <Page title="Employee Management" sub="Module 1 · automatic IDs, encrypted bank details, transfer history"
        actions={<>{can('employees.write') && <button className="btn" onClick={() => setImp('fullName,mobile,joiningDate,employmentType\n')}><Upload size={16} />Bulk import</button>}
          <button className="btn" onClick={() => download('/employees/export.csv', `employees-${todayIST()}.csv`).catch((e) => toast(e.message, 'bad'))}><Download size={16} />Export CSV</button>
          {can('employees.write') && <button className="btn primary" onClick={() => setEdit({ joiningDate: todayIST(), employmentType: 'Permanent', status: 'Active' })}><Plus size={16} />Add employee</button>}</>}>
        {err && <div className="alert bad">{err}</div>}
        <Card pad={false}><div className="pad">
          <div className="toolbar"><label className="search"><input placeholder="Search name, code or mobile…" value={q} onChange={(e) => setQ(e.target.value)} /></label><span className="small muted">{list?.total ?? 0} employees</span></div>
          <Table search={false} rows={list?.rows || []} onRow={(e: any) => api(`/employees/${e.id}`).then(setView)} empty="No employees yet – add the first one"
            filters={[{ key: 'd', label: 'Department', get: (e: any) => e.department || '—' }, { key: 's', label: 'Status', get: (e: any) => e.status }]}
            cols={[{ h: 'Employee', text: (e: any) => e.full_name, render: (e: any) => <div className="who"><span className="av">{e.full_name.split(' ').map((x: string) => x[0]).slice(0, 2).join('')}</span><div><b>{e.full_name}</b><div className="small muted">{e.code}</div></div></div> },
              { h: 'Department', text: (e: any) => e.department || '—' }, { h: 'Designation', text: (e: any) => e.designation || '—' }, { h: 'Manager', text: (e: any) => e.manager_name || '—' },
              { h: 'Project / site', text: (e: any) => [e.project_name, e.site_name].filter(Boolean).join(' · ') || '—' },
              ...(can('employees.salary.read') ? [{ h: 'Gross', right: true, text: (e: any) => inr(e.gross_salary), sort: (e: any) => e.gross_salary }] : []),
              { h: 'Status', render: (e: any) => <Status s={e.status} />, text: (e: any) => e.status }]} />
        </div></Card>
        {view && <Modal title={`${view.full_name} · ${view.code}`} wide onClose={() => setView(null)} footer={can('employees.write') && <button className="btn primary" onClick={() => { setEdit(toForm(view)); setView(null); }}>Edit</button>}>
          <div className="grid g3 tight">{[['Mobile', view.mobile], ['Email', view.email], ['Joining', fmtD(view.joining_date)], ['Type', view.employment_type], ['Status', view.status],
            ['Gross salary', view.gross_salary != null ? inr(view.gross_salary) : 'Hidden for your role'], ['Bank account', view.bank_account || '—'], ['PAN', view.pan || '—'], ['GPS consent', view.gps_consent ? 'Given' : 'Not given'], ['Emergency contact', view.emergency_contact]]
            .map(([k, v]) => <div className="kv" key={k as string}><span className="small muted">{k}</span><b>{(v as any) || '—'}</b></div>)}</div>
          <h3 className="mt">Transfer / change history</h3>
          {view.transfers.length ? <ul className="feed">{view.transfers.map((t: any) => <li key={t.id}>{fmtD(t.effective_date)} · {Object.keys(t.changes).join(', ')}{t.reason ? ` – ${t.reason}` : ''}</li>)}</ul> : <p className="small muted">No changes recorded.</p>}
        </Modal>}
        {edit && <Modal title={edit.id ? `Edit ${edit.code}` : 'New employee'} wide onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
          {!edit.id && <p className="small muted">The employee ID (SDI-xxxx) is generated automatically.</p>}
          <Form fields={fields} value={edit} onChange={setEdit} cols={3} />
        </Modal>}
        {imp !== null && <Modal title="Bulk import" onClose={() => setImp(null)} footer={<button className="btn primary" onClick={doImport}>Import</button>}>
          <p className="small muted">Paste CSV rows (first line is the header). All rows are checked first – if any row is wrong, nothing is saved.</p>
          <textarea className="inp mono" rows={8} value={imp} onChange={(e) => setImp(e.target.value)} />
        </Modal>}
      </Page>
    </Shell>
  );
}
