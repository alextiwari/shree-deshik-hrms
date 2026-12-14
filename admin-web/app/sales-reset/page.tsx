'use client';
// Super Admin: remove test sales data (leads, inventory, bookings, receipts, brokers, loan files) before entering the real data.
// HR, attendance, leave, payroll, projects & sites and all settings stay. Needs the typed words DELETE SALES DATA.
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { ErrorBox, PageHead, useLoad, useToast } from '@/components/ui';
import { post } from '@/lib/api';
import { useApp } from '@/lib/ctx';

function SalesReset() {
  const { me } = useApp(); const toast = useToast(); const P = useLoad<any>(me?.role === 'super_admin' ? '/admin/sales-reset' : null);
  const [pick, setPick] = useState<Set<string>>(new Set()); const [txt, setTxt] = useState(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const [done, setDone] = useState<any>(null);
  useEffect(() => { if (P.data) setPick(new Set(P.data.parts.filter((p: any) => p.rows > 0).map((p: any) => p.key))); }, [P.data]);
  if (me && me.role !== 'super_admin') return <div className="card"><div className="card-b"><b>Only the Super Admin can reset sales data.</b></div></div>;
  const ok = txt.trim().toUpperCase() === 'DELETE SALES DATA' && pick.size > 0;
  return <>
    <PageHead title="Reset sales data" sub="Remove the old / test sales data so the real data can be entered fresh. This cannot be undone – the nightly backup keeps the old copy." />
    <ErrorBox e={P.error ?? err} />
    {done && <div className="note mb"><b>Done.</b> {done.rows} rows removed. Accounts entries of the removed bookings and receipts are reversed at the next accounts sync.</div>}
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card"><div className="card-b">
        <h3 className="mb">What to remove</h3>
        {P.data?.parts.map((p: any) => <label key={p.key} className="chk-row"><input type="checkbox" checked={pick.has(p.key)} onChange={e => { const s = new Set(pick); e.target.checked ? s.add(p.key) : s.delete(p.key); setPick(s); }} /><span><b>{p.label}</b><small className="muted">{p.rows} rows</small></span></label>)}
        <p className="small muted">Removing inventory also removes bookings (a booking needs its unit).</p>
      </div></div>
      <div className="card" style={{ borderColor: 'var(--c-danger)' }}><div className="card-b">
        <h3 className="mb" style={{ color: 'var(--c-danger)' }}><I.TriangleAlert size={17} style={{ verticalAlign: '-3px' }} /> Stays safe</h3>
        <p className="small" style={{ marginTop: 0 }}>{P.data?.keeps}</p>
        <label className="small muted">Type <b>DELETE SALES DATA</b> to confirm</label>
        <input value={txt} onChange={e => setTxt(e.target.value)} placeholder="DELETE SALES DATA" style={{ marginTop: 6 }} />
        <button className="btn mt" style={{ background: ok ? 'var(--c-danger)' : undefined, color: ok ? '#fff' : undefined, borderColor: ok ? 'var(--c-danger)' : undefined, width: '100%', justifyContent: 'center' }} disabled={!ok || busy}
          onClick={async () => { setBusy(true); setErr(null); try { const r = await post('/admin/sales-reset', { parts: [...pick], confirm: txt }); setDone(r); setTxt(''); toast(`${r.rows} rows removed`); P.reload(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>
          <I.Eraser size={15} />{busy ? 'Removing…' : 'Remove the chosen sales data'}</button>
      </div></div>
    </div>
  </>;
}
export default function Page() { return <AdminPage><SalesReset /></AdminPage>; }
