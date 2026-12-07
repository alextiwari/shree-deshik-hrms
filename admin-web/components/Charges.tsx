'use client';
// Sales → Project charges: every project its own extra charges on a booking (GST, stamp duty, registration, DGVCL, gram panchayat, parking, DG backup, maintenance …).
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, PageHead, useLoad, useToast } from '@/components/ui';
import { api, inr } from '@/lib/api';
import { useApp } from '@/lib/ctx';

type Ch = { grp?: string | null; collect?: string; name: string; calc: 'pct' | 'fixed' | 'per_sqft'; value: number | string; paid_to: string; applies_to?: string | null; optional?: boolean; note?: string | null; is_active?: boolean };
const CATS = ['', 'Flat', 'Shop', 'Office', 'Row house', 'Villa', 'Plot', 'Industrial plot', 'Shed'];
const GROUPS = ['Government & taxes', 'Utility connections', 'Local body', 'Society & maintenance', 'Amenities & extras', 'Legal & documentation', 'Other'];
export function ProjectCharges() {
  const P = useLoad<any[]>('/crm/all-projects'); const { can } = useApp(); const edit = can('crm.inventory.manage', 'settings.manage'); const toast = useToast();
  const [pid, setPid] = useState(''); const [rows, setRows] = useState<Ch[] | null>(null); const [presets, setPresets] = useState<any[]>([]); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const [ex, setEx] = useState({ price: 3000000, sqft: 1000 });
  useEffect(() => { if (!pid && P.data?.length) setPid(String(P.data.find((x: any) => x.for_sale)?.id ?? P.data[0].id)); }, [P.data, pid]);
  useEffect(() => { if (!pid) return; setRows(null); api(`/crm/projects/${pid}/charges`).then((r: any) => { setRows(r.charges.map((x: any) => ({ ...x }))); setPresets(r.presets); }).catch(setErr); }, [pid]);
  const set = (i: number, x: Partial<Ch>) => setRows(rows!.map((r, k) => k === i ? { ...r, ...x } : r));
  const amt = (r: Ch) => { const v = Number(r.value) || 0; return r.calc === 'pct' ? ex.price * v / 100 : r.calc === 'per_sqft' ? v * ex.sqft : v; };
  const live = (rows ?? []).filter(r => r.is_active !== false && !r.optional); const total = ex.price + live.reduce((a, r) => a + amt(r), 0);
  const save = async () => { setErr(null); setBusy(true); try { const r: any = await api(`/crm/projects/${pid}/charges`, { method: 'PUT', body: { charges: rows!.map(r => ({ ...r, value: Number(r.value) || 0 })) } }); setRows(r.charges); toast('Saved – new bookings of this project get these charges'); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const unused = presets.filter(p => !(rows ?? []).some(r => r.name.toLowerCase() === p.name.toLowerCase()));
  return <><PageHead title="Project charges" sub="Extra amounts on top of the agreement value – set once per project. Every new booking gets them in its cost sheet automatically.">
      <select value={pid} onChange={e => setPid(e.target.value)} style={{ minWidth: 220 }}>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></PageHead>
    <ErrorBox e={err} />
    {!rows ? <div className="empty">Loading…</div> : <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 320px', gap: 16 }}>
      <div className="card"><div className="card-h"><h3>Charges of this project ({rows.length})</h3>{edit && <span className="row" style={{ gap: 6 }}><select id="newgrp" defaultValue="Other" style={{ width: 170 }}>{GROUPS.map(g => <option key={g}>{g}</option>)}</select><button className="btn sm" onClick={() => setRows([...rows, { grp: (document.getElementById('newgrp') as HTMLSelectElement)?.value ?? 'Other', name: '', calc: 'fixed', value: 0, paid_to: 'builder' }])}><I.Plus size={13} />Add your own</button></span>}</div>
        <div className="card-b" style={{ overflowX: 'auto' }}>
          {!rows.length && <p className="muted">No charges yet. Add from the ready list below or make your own.</p>}
          {rows.length > 0 && <table className="tbl"><thead><tr><th>Name</th><th>How</th><th>Value</th><th>Paid to</th><th title="How the builder collects it: only shown in the cost sheet, or added to the payment schedule (Dues & demands)">Collect</th><th>Only for</th><th title="Optional – added only if the buyer takes it (parking, DG backup …)">Optional</th><th>On</th><th>On ₹{(ex.price / 1e5).toFixed(0)} L</th><th /></tr></thead><tbody>
            {rows.map((r, i) => <tr key={i} style={{ opacity: r.is_active === false ? .5 : 1 }}>
              <td>{r.grp && <div className="small muted">{r.grp}</div>}<input value={r.name} disabled={!edit} onChange={e => set(i, { name: e.target.value })} style={{ minWidth: 170 }} placeholder="e.g. Gram panchayat" />{r.note && <div className="small muted" style={{ maxWidth: 220 }}>{r.note}</div>}</td>
              <td><select value={r.calc} disabled={!edit} onChange={e => set(i, { calc: e.target.value as any })}><option value="pct">% of agreement</option><option value="fixed">Fixed ₹</option><option value="per_sqft">₹ per sq ft</option></select></td>
              <td><input type="number" step="0.01" value={r.value} disabled={!edit} onChange={e => set(i, { value: e.target.value })} style={{ width: 100 }} /></td>
              <td><select value={r.paid_to} disabled={!edit} onChange={e => set(i, { paid_to: e.target.value })}><option value="builder">Builder</option><option value="government">Government</option><option value="other">Other</option></select></td>
              <td><select value={r.collect ?? 'separate'} disabled={!edit} onChange={e => set(i, { collect: e.target.value })}><option value="separate">Cost sheet only</option><option value="booking">Due with booking</option><option value="agreement">Due at agreement (30 days)</option><option value="possession">Due at possession</option></select></td>
              <td><select value={r.applies_to ?? ''} disabled={!edit} onChange={e => set(i, { applies_to: e.target.value || null })}>{CATS.map(c => <option key={c} value={c}>{c || 'All units'}</option>)}</select></td>
              <td style={{ textAlign: 'center' }}><input type="checkbox" checked={!!r.optional} disabled={!edit} onChange={e => set(i, { optional: e.target.checked })} /></td>
              <td style={{ textAlign: 'center' }}><input type="checkbox" checked={r.is_active !== false} disabled={!edit} onChange={e => set(i, { is_active: e.target.checked })} /></td>
              <td className="num">{inr(Math.round(amt(r)))}</td>
              <td>{edit && <button className="btn sm ghost" onClick={() => setRows(rows.filter((_, k) => k !== i))}>✕</button>}</td></tr>)}</tbody></table>}
          {edit && unused.length > 0 && <><div className="row mt" style={{ alignItems: 'center' }}><span className="small muted">Ready list with suggested values – click to add, then change the value for this project.</span><button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => setRows([...rows, ...unused.filter(p => !p.optional).map(p => ({ ...p }))])}><I.ListPlus size={12} />Add all usual ones</button></div>
            {[...new Set(unused.map(p => p.grp ?? 'Other'))].map(g => <div key={g} className="mt"><b className="small">{g}</b><div className="row wrap" style={{ gap: 6, marginTop: 4 }}>{unused.filter(p => (p.grp ?? 'Other') === g).map(p => <button key={p.name} className="btn sm" title={p.note ?? ''} onClick={() => setRows([...rows, { ...p }])}><I.Plus size={12} />{p.name}{p.value ? ` · ${p.calc === 'pct' ? p.value + '%' : p.calc === 'per_sqft' ? '₹' + p.value + '/ft²' : '₹' + Number(p.value).toLocaleString('en-IN')}` : ''}{p.optional ? ' (optional)' : ''}</button>)}</div></div>)}</>}
          {edit && <div className="row mt"><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save charges'}</button></div>}
        </div></div>
      <div className="card"><div className="card-h"><h3>Example cost sheet</h3></div><div className="card-b">
        <div className="form"><div className="fld"><label>Agreement value (₹)</label><input type="number" value={ex.price} onChange={e => setEx({ ...ex, price: Number(e.target.value) || 0 })} /></div><div className="fld"><label>Area (sq ft)</label><input type="number" value={ex.sqft} onChange={e => setEx({ ...ex, sqft: Number(e.target.value) || 0 })} /></div></div>
        <div className="kv mt"><span>Agreement value</span><b>{inr(ex.price)}</b></div>
        {live.map((r, i) => <div key={i} className="kv"><span>{r.name || '—'}</span><span>{inr(Math.round(amt(r)))}</span></div>)}
        <div className="kv" style={{ borderTop: '2px solid var(--c-border)' }}><b>Total cost to buyer</b><b style={{ color: '#E4773C' }}>{inr(Math.round(total))}</b></div>
        <p className="small muted">"Collect" other than "Cost sheet only" adds the charge to the buyer's payment schedule, so it shows in Dues & demands (possession charges fall due when you mark the "Possession" stage done). Optional charges (parking, DG backup …) are added only when chosen on the booking. Rates of GST / stamp duty change – confirm with your CA.</p></div></div>
    </div>}</>;
}
