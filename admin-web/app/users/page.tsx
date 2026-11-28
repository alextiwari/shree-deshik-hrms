'use client';
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Modal, Form, Badge, toast } from '@/components/ui';
import { api, fmtDT } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';
import { PERMISSIONS, ROLES } from '../../../shared/src/permissions';

const ROLE: Record<string, string> = { super_admin: 'Super Admin', hr_manager: 'HR Manager', accountant: 'Accountant', site_manager: 'Site Manager', department_head: 'Department Head', employee: 'Employee' };
export default function Users() {
  const [users, reload] = useLoad<any[]>('/users'); const [emps] = useLoad<any>('/employees?pageSize=200');
  const [add, setAdd] = useState<any>(null); const [edit, setEdit] = useState<any>(null);
  return (
    <Shell title="Users & Roles">
      <Page title="Users, Roles & Permissions" sub="Module 24 · argon2id passwords · forced password change on first login · lockout after 5 failed attempts"
        actions={<button className="btn primary" onClick={() => setAdd({ role: 'employee', initialPassword: '' })}><Plus size={16} />Create login</button>}>
        <Card><Table rows={users || []} onRow={(u: any) => setEdit({ id: u.id, role: u.role, isActive: u.is_active, login: u.login })} cols={[{ h: 'Login', key: 'login' }, { h: 'Employee', text: (u: any) => `${u.full_name || '—'} (${u.code || ''})` },
          { h: 'Role', text: (u: any) => ROLE[u.role] }, { h: 'Status', render: (u: any) => <Badge tone={u.is_active ? 'ok' : 'muted'}>{u.is_active ? 'Active' : 'Disabled'}</Badge> }, { h: 'First password changed', text: (u: any) => (u.must_change_password ? 'No' : 'Yes') }, { h: 'Last login', text: (u: any) => fmtDT(u.last_login_at) }]} /></Card>
        <Card title="Permission matrix"><div className="table-wrap"><table className="t matrix"><thead><tr><th>Permission</th>{ROLES.map((r) => <th key={r}>{ROLE[r]}</th>)}</tr></thead>
          <tbody>{Object.entries(PERMISSIONS).map(([p, rs]) => <tr key={p}><td>{p}</td>{ROLES.map((r) => <td key={r} className="center">{(rs as readonly string[]).includes(r) ? '✓' : '—'}</td>)}</tr>)}</tbody></table></div>
          <p className="small muted mt">Employees use the Android app / self-service. Leave approval rights come from approval workflows, not from these roles alone.</p></Card>
        {add && <Modal title="Create login" onClose={() => setAdd(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/users', { body: { ...add, employeeId: Number(add.employeeId) } }), 'Login created – user must change the password at first login', toast, reload)) setAdd(null); }}>Create</button>}>
          <Form value={add} onChange={setAdd} fields={[{ k: 'employeeId', label: 'Employee', type: 'select', num: true, options: (emps?.rows || []).map((e: any) => [e.id, `${e.full_name} (${e.code})`]) }, { k: 'login', label: 'Login name', req: true },
            { k: 'role', label: 'Role', type: 'select', empty: false, options: ROLES.map((r) => [r, ROLE[r]]) }, { k: 'initialPassword', label: 'Temporary password (10+ chars, letters and numbers)', type: 'password', req: true }]} /></Modal>}
        {edit && <Modal title={`Edit ${edit.login}`} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/users/${edit.id}`, { method: 'PATCH', body: { role: edit.role, isActive: edit.isActive } }), 'User updated', toast, reload)) setEdit(null); }}>Save</button>}>
          <Form value={edit} onChange={setEdit} fields={[{ k: 'role', label: 'Role', type: 'select', empty: false, options: ROLES.map((r) => [r, ROLE[r]]) }, { k: 'isActive', label: 'Account active', type: 'check' }]} /></Modal>}
      </Page>
    </Shell>
  );
}
