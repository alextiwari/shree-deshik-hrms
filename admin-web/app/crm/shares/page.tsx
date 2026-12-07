'use client';
// Who sent which project to which customer on WhatsApp – sales person-wise and project-wise.
import { useState } from 'react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { PageHead, Stat, useLoad } from '@/components/ui';
import { fmtDT } from '@/lib/api';
import * as I from 'lucide-react';

function Shares() {
  const t = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); const [q, setQ] = useState({ from: new Date(Date.parse(t) - 29 * 864e5).toISOString().slice(0, 10), to: t });
  const D = useLoad<any>(`/crm/reports/shares?from=${q.from}&to=${q.to}`, [q.from, q.to]); const d = D.data;
  return <><PageHead title="WhatsApp share report" sub="Every project detail / brochure sent from the app or website, with who sent it to which customer.">
      <label className="small">From <input type="date" value={q.from} onChange={e => setQ({ ...q, from: e.target.value })} /></label><label className="small">To <input type="date" value={q.to} onChange={e => setQ({ ...q, to: e.target.value })} /></label></PageHead>
    <div className="grid g3 mb"><Stat icon={<I.Send size={18} />} label="Shares" value={d?.rows.length ?? '…'} /><Stat icon={<I.Users size={18} />} label="Customers reached" value={d?.customers ?? '…'} /><Stat icon={<I.Building2 size={18} />} label="Most shared project" value={d?.by_project[0]?.name ?? '—'} sub={d?.by_project[0] ? `${d.by_project[0].n} times` : ''} /></div>
    <div className="grid g2 mb"><div className="card"><div className="card-h"><h3>By sales person</h3></div><DataTable rows={d?.by_person} cols={[{ key: 'name', label: 'Sent by' }, { key: 'n', label: 'Shares', num: true }]} /></div>
      <div className="card"><div className="card-h"><h3>By project</h3></div><DataTable rows={d?.by_project} cols={[{ key: 'name', label: 'Project' }, { key: 'n', label: 'Times sent', num: true }]} /></div></div>
    <div className="card"><DataTable rows={d?.rows} loading={D.loading} exportName="whatsapp-shares" cols={[{ key: 'at', label: 'When', render: r => fmtDT(r.at) }, { key: 'by_name', label: 'Sent by' }, { key: 'lead', label: 'Customer', render: r => <div><b>{r.lead}</b><div className="small muted">{r.phone} · {String(r.status).replace(/_/g, ' ')}</div></div> },
      { key: 'projects', label: 'Projects', render: r => r.projects.join(', ') }, { key: 'parts', label: 'What was sent', render: r => <span className="small">{r.parts}</span> }]} /></div></>;
}
export default function Page() { return <AdminPage><Shares /></AdminPage>; }
