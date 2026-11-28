'use client';
import { useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, Modal, PageHead, useLoad } from '@/components/ui';
import { fmtDT } from '@/lib/api';
function Audit() {
  const [entity, setEntity] = useState(''); const { data, loading } = useLoad<any[]>(`/audit-logs${entity ? '?entity=' + entity : ''}`, [entity]); const [v, setV] = useState<any>(null);
  return <>
    <PageHead title="Audit Logs" sub="Every create, update, approval, payment, salary change, GPS view and login — with before/after values. Sensitive fields are redacted." />
    <div className="card"><DataTable rows={data} loading={loading} onRow={setV} exportName="audit-log" pageSize={40}
      filters={<select value={entity} onChange={e => setEntity(e.target.value)}><option value="">All entities</option>{['employees', 'attendance', 'payroll_runs', 'expense_claims', 'leave', 'policies', 'assets', 'users', 'roles', 'branding', 'themes', 'gps'].map(x => <option key={x}>{x}</option>)}</select>}
      cols={[{ key: 'created_at', label: 'When', render: r => fmtDT(r.created_at) }, { key: 'email', label: 'User', render: r => r.email ?? <span className="muted">system</span> }, { key: 'action', label: 'Action', render: r => <Badge c={r.action.includes('salary') || r.action.includes('reject') ? 'b-orange' : 'b-navy'}>{r.action}</Badge> }, { key: 'entity', label: 'Entity' }, { key: 'entity_id', label: 'ID' }]} /></div>
    {v && <Modal size="lg" title={`${v.action} · ${v.entity} #${v.entity_id ?? ''}`} onClose={() => setV(null)}><div className="grid g2"><div><h3 className="mb">Before</h3><pre className="mono card card-b" style={{ whiteSpace: 'pre-wrap', maxHeight: 420, overflow: 'auto' }}>{JSON.stringify(v.before, null, 2) ?? '—'}</pre></div><div><h3 className="mb">After</h3><pre className="mono card card-b" style={{ whiteSpace: 'pre-wrap', maxHeight: 420, overflow: 'auto' }}>{JSON.stringify(v.after, null, 2) ?? '—'}</pre></div></div></Modal>}
  </>;
}
export default function Page() { return <AdminPage><Audit /></AdminPage>; }
