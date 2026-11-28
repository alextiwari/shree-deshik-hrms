'use client';
import { useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { ResourceTable } from '@/components/ResourcePage';
import { Badge, PageHead, Person, Tabs } from '@/components/ui';
import { inr, fmtDate } from '@/lib/api';
const METHODS: [string, string][] = [['fixed_monthly', 'Fixed monthly'], ['per_day', 'Per day attended'], ['per_km', 'Per km'], ['per_trip', 'Per trip'], ['actual_claim', 'Actual claim (via expenses)'], ['custom', 'Custom amount']];
function Allowances() {
  const [tab, setTab] = useState('assign');
  return <>
    <PageHead title="Allowances & Benefits" sub="Petrol, mobile, food, travel, vehicle, accommodation and custom benefits — assigned by employee, department, designation or project, with limits and effective dates" />
    <Tabs tabs={[['assign', 'Assignments'], ['types', 'Allowance types'], ['usage', 'Km / trip usage']]} value={tab} onChange={setTab} />
    {tab === 'assign' && <ResourceTable resource="employee_allowances" title="Allowance" writePerm={['allowances.manage']} defaults={{ scope: 'employee', status: 'active', effective_from: new Date().toISOString().slice(0, 10) }} canDelete={false}
      cols={[{ key: 'allowance_name', label: 'Allowance', render: r => <div><b>{r.allowance_name}</b><div className="small muted">{METHODS.find(m => m[0] === r.calc_method)?.[1]}</div></div> }, { key: 'scope', label: 'Assigned to', render: r => <div><Badge c="b-navy" s={r.scope} /><div className="small" style={{ marginTop: 4 }}>{r.employee_name ?? r.department_name ?? r.designation_name ?? r.project_name}</div></div> },
        { key: 'amount', label: 'Rate', num: true, render: r => inr(r.amount) }, { key: 'monthly_limit', label: 'Monthly limit', num: true, render: r => inr(r.monthly_limit) }, { key: 'effective_from', label: 'Effective', render: r => `${fmtDate(r.effective_from)}${r.effective_to ? ' → ' + fmtDate(r.effective_to) : ''}` }, { key: 'status', label: 'Status', render: r => <Badge s={r.status === 'paused' ? 'pending' : r.status}>{r.status}</Badge> }]}
      fields={[{ name: 'allowance_type_id', label: 'Allowance type', type: 'select', source: '/m/allowance_types', required: true }, { name: 'scope', label: 'Assign by', type: 'select', options: [['employee', 'Employee'], ['department', 'Department'], ['designation', 'Designation'], ['project', 'Project']] },
        { name: 'employee_id', label: 'Employee', type: 'select', source: '/employees', sourceLabel: e => `${e.full_name} (${e.employee_code})`, showIf: v => (v.scope ?? 'employee') === 'employee' }, { name: 'department_id', label: 'Department', type: 'select', source: '/m/departments', showIf: v => v.scope === 'department' }, { name: 'designation_id', label: 'Designation', type: 'select', source: '/m/designations', showIf: v => v.scope === 'designation' }, { name: 'project_id', label: 'Project', type: 'select', source: '/m/projects', showIf: v => v.scope === 'project' },
        { name: 'amount', label: 'Amount / rate (₹)', type: 'number', required: true, hint: 'Per month, per day, per km or per trip depending on type' }, { name: 'monthly_limit', label: 'Monthly limit (₹)', type: 'number' }, { name: 'effective_from', label: 'Effective from', type: 'date', required: true }, { name: 'effective_to', label: 'Effective to / expiry', type: 'date' },
        { name: 'status', label: 'Status', type: 'select', options: [['active', 'Active'], ['paused', 'Paused'], ['discontinued', 'Discontinued']] }, { name: 'notes', label: 'Notes', type: 'textarea' }]} />}
    {tab === 'types' && <ResourceTable resource="allowance_types" title="Allowance type" writePerm={['allowances.manage']} defaults={{ calc_method: 'fixed_monthly', is_taxable: true, is_active: true }}
      cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name', render: r => <b>{r.name}</b> }, { key: 'calc_method', label: 'Calculation', render: r => METHODS.find(m => m[0] === r.calc_method)?.[1] }, { key: 'is_taxable', label: 'Taxable', render: r => r.is_taxable ? 'Yes' : 'No' }]}
      fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'calc_method', label: 'Calculation method', type: 'select', options: METHODS, required: true }, { name: 'default_amount', label: 'Default amount', type: 'number' }, { name: 'is_taxable', label: 'Taxable', type: 'bool' }, { name: 'is_active', label: 'Active', type: 'bool' }]} />}
    {tab === 'usage' && <ResourceTable resource="allowance_usage" title="Usage" writePerm={['allowances.manage']} defaults={{ status: 'approved' }}
      cols={[{ key: 'employee_id', label: 'Employee #' }, { key: 'usage_date', label: 'Date', render: r => fmtDate(r.usage_date) }, { key: 'quantity', label: 'Km / trips', num: true }, { key: 'note', label: 'Note' }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }]}
      fields={[{ name: 'employee_allowance_id', label: 'Allowance assignment #', type: 'number', required: true }, { name: 'employee_id', label: 'Employee', type: 'select', source: '/employees', sourceLabel: e => e.full_name, required: true }, { name: 'usage_date', label: 'Date', type: 'date', required: true }, { name: 'quantity', label: 'Km / trips', type: 'number', required: true }, { name: 'note', label: 'Note' }, { name: 'status', label: 'Status', type: 'select', options: [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']] }]} />}
  </>;
}
export default function Page() { return <AdminPage><Allowances /></AdminPage>; }
