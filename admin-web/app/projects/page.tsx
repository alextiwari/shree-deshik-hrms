'use client';
import { AdminPage } from '@/components/AdminPage';
import { ResourceTable } from '@/components/ResourcePage';
import { Badge, PageHead } from '@/components/ui';
import { inr, fmtDate } from '@/lib/api';
export default function Page() { return <AdminPage><PageHead title="Projects" sub="Project master — manpower, sites and project-wise expense ledgers" />
  <ResourceTable resource="projects" title="Project" writePerm={['org.manage']} defaults={{ company_id: 1, status: 'active' }}
    cols={[{ key: 'code', label: 'Code', render: r => <span className="mono">{r.code}</span> }, { key: 'name', label: 'Project', render: r => <b>{r.name}</b> }, { key: 'client_name', label: 'Description / client' }, { key: 'start_date', label: 'Start', render: r => fmtDate(r.start_date) }, { key: 'site_count', label: 'Sites', num: true }, { key: 'manpower', label: 'Manpower', num: true }, { key: 'budget', label: 'Budget', num: true, render: r => inr(r.budget) }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }]}
    fields={[{ name: 'code', label: 'Code' }, { name: 'name', label: 'Name', required: true }, { name: 'client_name', label: 'Client / description' }, { name: 'manager_employee_id', label: 'Project Manager (approves site staff leave)', type: 'select', source: '/employees', sourceLabel: (e: any) => `${e.full_name} (${e.employee_code})` }, { name: 'status', label: 'Status', type: 'select', options: [['planned', 'Planned'], ['active', 'Active'], ['on_hold', 'On hold'], ['completed', 'Completed']] }, { name: 'start_date', label: 'Start date', type: 'date' }, { name: 'end_date', label: 'End date', type: 'date' }, { name: 'budget', label: 'Budget (₹)', type: 'number' }]} /></AdminPage>; }
