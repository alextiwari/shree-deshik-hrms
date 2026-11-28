'use client';
import { AdminPage } from '@/components/AdminPage';
import { ResourceTable } from '@/components/ResourcePage';
import { Badge, PageHead } from '@/components/ui';
export default function Page() { return <AdminPage><PageHead title="Departments" sub="Unlimited departments with hierarchy and department heads (used for approvals and scoped access)" />
  <ResourceTable resource="departments" title="Department" writePerm={['org.manage']} defaults={{ company_id: 1, is_active: true }}
    cols={[{ key: 'name', label: 'Department', render: r => <b>{r.name}</b> }, { key: 'parent_name', label: 'Parent' }, { key: 'head_name', label: 'Department head' }, { key: 'employee_count', label: 'Employees', num: true }, { key: 'is_active', label: 'Status', render: r => <Badge s={r.is_active ? 'active' : 'inactive'} /> }]}
    fields={[{ name: 'name', label: 'Name', required: true }, { name: 'parent_id', label: 'Parent department', type: 'select', source: '/m/departments' }, { name: 'head_employee_id', label: 'Department head', type: 'select', source: '/employees', sourceLabel: e => `${e.full_name} (${e.employee_code})` }, { name: 'is_active', label: 'Active', type: 'bool' }]} /></AdminPage>; }
