'use client';
import { AdminPage } from '@/components/AdminPage';
import { ResourceTable } from '@/components/ResourcePage';
import { Badge, PageHead } from '@/components/ui';
export default function Page() { return <AdminPage><PageHead title="Designations" sub="Job titles and levels; allowances and sounds can be assigned by designation" />
  <ResourceTable resource="designations" title="Designation" writePerm={['org.manage']} defaults={{ level: 1, is_active: true }}
    cols={[{ key: 'name', label: 'Designation', render: r => <b>{r.name}</b> }, { key: 'level', label: 'Level', num: true }, { key: 'is_active', label: 'Status', render: r => <Badge s={r.is_active ? 'active' : 'inactive'} /> }]}
    fields={[{ name: 'name', label: 'Name', required: true }, { name: 'level', label: 'Level (1 = entry)', type: 'number' }, { name: 'is_active', label: 'Active', type: 'bool' }]} /></AdminPage>; }
