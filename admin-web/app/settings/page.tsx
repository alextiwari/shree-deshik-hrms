'use client';
import { useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { ResourceTable } from '@/components/ResourcePage';
import { PageHead, Tabs, useLoad, useToast, Badge } from '@/components/ui';
import { patch } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { WhatsAppSettings } from '@/components/WhatsAppSettings';

function Settings() {
  const { can } = useApp(); const toast = useToast(); const [tab, setTab] = useState(can('settings.manage') ? 'whatsapp' : 'approvers'); const s = useLoad<any[]>(can('settings.manage') ? '/settings' : null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  return <>
    <PageHead title="System Settings" sub="WhatsApp daily report, punch-out reminders, GPS, selfie, uploads, payroll text and approver mappings" />
    <Tabs tabs={[...(can('settings.manage') ? [['whatsapp', 'WhatsApp report'], ['system', 'System']] as [string, string][] : []), ['approvers', 'HR / Accounts / Company Head approvers']]} value={tab} onChange={setTab} />
    {tab === 'system' && <div className="grid g2">{(s.data ?? []).map(x => <div key={x.key} className="card"><div className="card-h"><h3 className="mono">{x.key}</h3></div><div className="card-b">
      <textarea className="mono" style={{ width: '100%', minHeight: 110, border: '1px solid var(--c-border)', borderRadius: 9, padding: 10, background: 'var(--c-surface)' }} value={edit[x.key] ?? JSON.stringify(x.value, null, 2)} onChange={e => setEdit({ ...edit, [x.key]: e.target.value })} />
      <button className="btn sm primary mt" disabled={edit[x.key] == null} onClick={async () => { try { await patch(`/settings/${x.key}`, { value: JSON.parse(edit[x.key]) }); toast('Saved'); const n = { ...edit }; delete n[x.key]; setEdit(n); s.reload(); } catch (e: any) { toast(e.message, true); } }}>Save</button></div></div>)}</div>}
    {tab === 'whatsapp' && <WhatsAppSettings />}
    {tab === 'approvers' && <><div className="note mb">Workflow steps “hr”, “accountant”, “company_head” and “super_admin” resolve to the users mapped here (falls back to users with that role).</div>
      <ResourceTable resource="org_approvers" title="Approver" writePerm={['workflows.manage']} cols={[{ key: 'approver_type', label: 'Approver type', render: r => <Badge c="b-navy" s={r.approver_type} /> }, { key: 'email', label: 'User' }]} fields={[{ name: 'approver_type', label: 'Type', type: 'select', options: [['hr', 'HR'], ['accountant', 'Accountant'], ['company_head', 'Company Head'], ['super_admin', 'Super Admin']], required: true }, { name: 'user_id', label: 'User', type: 'select', source: '/users', sourceLabel: u => u.email, required: true }]} /></>}
  </>;
}
export default function Page() { return <AdminPage><Settings /></AdminPage>; }
