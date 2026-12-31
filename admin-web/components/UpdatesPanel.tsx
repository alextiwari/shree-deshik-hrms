'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, useLoad, useToast } from '@/components/ui';
import { post, fmtDT } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { PhoneVersions } from '@/components/SecurityPanel';

/** Server & app updates: status, "Update now" (Super Admin), choose which divisions must take the newest app. */
export function UpdatesPanel() {
  const toast = useToast(); const { me } = useApp(); const st = useLoad<any>('/updates/status'); const pol = useLoad<any>('/public/app-version');
  const [notes, setNotes] = useState(''); const [pick, setPick] = useState<string[]>([]);
  const run = async (path: string, body: any, ok: string) => { try { await post(path, body); toast(ok); setPick([]); pol.reload(); st.reload(); } catch (e: any) { toast(e.message, true); } };
  const s = st.data; const superAdmin = me?.role === 'super_admin';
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
      <p className="small muted mt">Only the people of a division that changed get the update popup, and they must update. Nobody else is asked: attendance and everything else keeps working on the app they have.</p>
      <div style={{ overflowX: 'auto' }}><table className="tbl mt"><thead><tr><th></th><th>Division</th><th>Needs version</th><th>Phones</th><th>Not updated yet</th></tr></thead><tbody>
        {(s?.divisions ?? []).map((d: any) => <tr key={d.key}><td><input type="checkbox" aria-label={d.name} checked={pick.includes(d.key)} onChange={e => setPick(e.target.checked ? [...pick, d.key] : pick.filter(x => x !== d.key))} /></td>
          <td>{d.name}</td><td>{d.version ? `v${d.version}` : <span className="muted">any</span>}</td><td>{d.phones}</td><td>{d.older ? <Badge c="b-amber">{d.older}</Badge> : <span className="muted">0</span>}</td></tr>)}
      </tbody></table></div>
      <div className="fld mt"><label>“What’s new” text shown in the popup (optional)</label><textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g. नया material stock section, fingerprint login" /></div>
      <div className="row mt" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={!pick.length} onClick={() => run('/updates/send', { divisions: pick, ...(notes && { notes }) }, 'Sent: these divisions must update')}>Send newest version to ticked divisions</button>
        <button className="btn" onClick={async () => { try { await post('/updates/app-policy', { force_latest: false, min_build: 0 }); await run('/updates/send', { divisions: [] }, 'Taken back'); } catch (e: any) { toast(e.message, true); } }}>Take back what was sent by hand</button></div>
    </div></div>
  </div>
  {superAdmin || me?.role === 'admin' ? <PhoneVersions latest={pol.data?.build} /> : null}</>;
}
