'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, Modal, PageHead, Stat, useLoad, useToast } from '@/components/ui';
import { fmtDT, post } from '@/lib/api';
import { useApp } from '@/lib/ctx';

/** Administration → System Errors: every unexpected error on the server or website, grouped, with personal data masked. */
function Errors() {
  const toast = useToast(); const { me } = useApp();
  const [status, setStatus] = useState('open'); const { data, loading, reload } = useLoad<any>(`/system/errors?status=${status}`, [status]); const [v, setV] = useState<any>(null);
  const act = async (p: string, msg: string) => { try { await post(p, {}); toast(msg); setV(null); reload(); } catch (e: any) { toast(e.message, true); } };
  const src = (s: string) => s === 'web' ? <Badge c="b-amber">Website</Badge> : s === 'process' ? <Badge c="b-red">Server job</Badge> : <Badge c="b-navy">Server</Badge>;
  return <>
    <PageHead title="System Errors" sub="Errors that happened on the server or website. Super Admin and Admin get an alert (at most once an hour per error). Personal data is masked.">
      {me?.role === 'super_admin' && <button className="btn" onClick={async () => { try { await post('/system/errors/test', {}); } catch { /* the test error is expected */ } toast('Test error created – check your notifications (bell icon / phone)'); reload(); }}><I.Bell size={15} />Send test alert</button>}
    </PageHead>
    <div className="grid g2 mb">
      <Stat icon={<I.AlertTriangle size={18} />} label="Open errors" value={data?.open ?? '—'} color="var(--c-danger)" />
      <Stat icon={<I.Clock size={18} />} label="Open, seen in last 24 hours" value={data?.today ?? '—'} />
    </div>
    <div className="card"><DataTable rows={data?.rows} loading={loading} onRow={setV} exportName="system-errors" pageSize={40} empty={status === 'open' ? 'No open errors – everything is running fine ✓' : 'No records'}
      filters={<select value={status} onChange={e => setStatus(e.target.value)}><option value="open">Open</option><option value="resolved">Fixed</option><option value="all">All</option></select>}
      actions={status === 'open' && data?.rows?.length ? <button className="btn sm" onClick={() => act('/system/errors/resolve-all', 'All marked as fixed')}><I.CheckCheck size={13} />Mark all fixed</button> : null}
      cols={[{ key: 'last_at', label: 'Last seen', render: r => fmtDT(r.last_at) }, { key: 'source', label: 'Where', render: r => src(r.source) },
        { key: 'path', label: 'Page / API', render: r => <span className="mono small">{`${r.method ?? ''} ${r.path ?? ''}`.trim() || '—'}</span> },
        { key: 'message', label: 'Error' }, { key: 'count', label: 'Times', num: true }]} /></div>
    {v && <Modal size="lg" title={v.message} onClose={() => setV(null)}
      footer={!v.resolved_at ? <button className="btn primary" onClick={() => act(`/system/errors/${v.id}/resolve`, 'Marked as fixed')}><I.Check size={15} />Mark fixed</button> : undefined}>
      <div className="kv"><span className="muted">Where</span><span>{src(v.source)} <span className="mono small">{v.method} {v.path}</span></span></div>
      <div className="kv"><span className="muted">Times</span><b>{v.count}</b></div>
      <div className="kv"><span className="muted">First / last seen</span><span>{fmtDT(v.first_at)} → {fmtDT(v.last_at)}</span></div>
      <div className="kv"><span className="muted">Last user</span><span>{v.last_user ?? '—'}{v.app_build ? ` · app build ${v.app_build}` : ''}</span></div>
      {v.resolved_at && <div className="kv"><span className="muted">Fixed</span><span>{fmtDT(v.resolved_at)} · {v.resolved_by ?? ''}</span></div>}
      <h3 className="mb mt">Technical details (for the developer)</h3>
      <pre className="mono card card-b" style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{v.stack ?? '—'}</pre>
      <p className="small muted">If it happens again after being marked fixed, it opens again and you get a new alert.</p>
    </Modal>}
  </>;
}
export default function Page() { return <AdminPage><Errors /></AdminPage>; }
