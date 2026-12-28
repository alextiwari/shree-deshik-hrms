'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, useLoad, useToast } from '@/components/ui';
import { post, fmtDT } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { PhoneVersions } from '@/components/SecurityPanel';

/** Server & app updates: status, "Update now" (Super Admin), make the newest app mandatory. */
export function UpdatesPanel() {
  const toast = useToast(); const { me } = useApp(); const st = useLoad<any>('/updates/status'); const pol = useLoad<any>('/public/app-version');
  const [notes, setNotes] = useState('');
  const s = st.data; const superAdmin = ['super_admin', 'admin'].includes(me?.role ?? '');
  return <><div className="grid g2">
    <div className="card"><div className="card-h"><h3><I.Server size={15} style={{ verticalAlign: -2 }} /> Server</h3></div><div className="card-b">
      <div className="kv"><span className="muted">Website version</span><b style={{ fontSize: 18 }}>{s?.server?.version ? `v${s.server.version}` : '—'} <span className="small muted mono">({s?.server?.commit ?? '—'})</span></b></div>
      {s?.server?.build && s?.app?.build ? <div className="kv"><span className="muted">Same as mobile app?</span><span>{s.same ? <Badge c="b-green">✓ Same – v{s.app.version}</Badge> : Number(s.server.build) < Number(s.app.build) ? <Badge c="b-amber">Website is older – press Update now</Badge> : <Badge c="b-amber">App build v{s.app.version} is older – it updates by itself</Badge>}</span></div> : null}
      <div className="kv"><span className="muted">Last updated</span><b>{fmtDT(s?.server?.updated_at)}</b></div>
      <div className="kv"><span className="muted">Last automatic check</span><span>{s?.last_run ? <><Badge s={s.last_run.status === 'failed' ? 'rejected' : s.last_run.status === 'running' ? 'pending' : 'approved'}>{s.last_run.status}</Badge> <span className="small muted">{s.last_run.message} · {fmtDT(s.last_run.at)}</span></> : <span className="muted small">automatic updates not turned on yet</span>}</span></div>
      {s?.update_requested && <div className="note small mt">Update requested – it starts within 5 minutes.</div>}
      <p className="small muted mt">The server updates itself every night at 2:15 AM (backup first; if the new version does not start, the old one is restored automatically).</p>
      {superAdmin && <button className="btn primary" onClick={async () => { try { const r = await post('/updates/request', {}); toast(r.message); st.reload(); } catch (e: any) { toast(e.message, true); } }}><I.RefreshCw size={15} />Update now</button>}
    </div></div>
    <div className="card"><div className="card-h"><h3><I.Smartphone size={15} style={{ verticalAlign: -2 }} /> Mobile app</h3></div><div className="card-b">
      <div className="kv"><span className="muted">Newest app on server</span><b>{s?.app?.version ? `v${s.app.version}` : '—'}</b></div>
      <div className="kv"><span className="muted">Published</span><span>{fmtDT(s?.app?.published_at)}</span></div>
      <div className="kv"><span className="muted">Update for phones</span><span>{pol.data?.min_build && s?.app?.build && pol.data.min_build >= s.app.build ? <Badge c="b-red">mandatory</Badge> : <Badge c="b-green">optional (popup with "Later")</Badge>}</span></div>
      <p className="small muted mt">When employees open the app they see “New update available → Update”. Mandatory = they must update before using the app.</p>
      <div className="fld mt"><label>“What’s new” text shown in the popup (optional)</label><textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g. नया material stock section, fingerprint login" /></div>
      <div className="row mt" style={{ gap: 8 }}>
        <button className="btn" onClick={async () => { try { await post('/updates/app-policy', { force_latest: false, min_build: 0, notes }); toast('Saved: update is optional'); pol.reload(); } catch (e: any) { toast(e.message, true); } }}>Optional update</button>
        <button className="btn danger" onClick={async () => { try { await post('/updates/app-policy', { force_latest: true, notes }); toast('Saved: everyone must update to the newest app'); pol.reload(); } catch (e: any) { toast(e.message, true); } }}>Make newest version mandatory</button></div>
    </div></div>
  </div>
  {superAdmin || me?.role === 'admin' ? <PhoneVersions latest={pol.data?.build} /> : null}</>;
}
