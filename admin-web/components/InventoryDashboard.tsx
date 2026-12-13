'use client';
/** Premium inventory overview: status tiles, availability donut, project-wise table, quick actions, recent unit changes. */
import { useState } from 'react';
import Link from 'next/link';
import * as I from 'lucide-react';
import { ErrorBox, PageHead, useLoad } from '@/components/ui';
import { download, fileUrl, fmtDT } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const COL = { available: '#16a34a', hold: '#d4a017', booked: '#2563eb', sold: '#dc2626' } as const;
const crore = (n: number) => n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : `₹${Math.round(n).toLocaleString('en-IN')}`;
const pct = (a: number, t: number) => t ? `${((a / t) * 100).toFixed(1)}%` : '0%';

function Donut({ t }: { t: any }) {
  const parts = (['available', 'hold', 'booked', 'sold'] as const).map(k => [k, t[k] as number] as const); const total = parts.reduce((a, [, v]) => a + v, 0) || 1;
  let acc = 0; const R = 52, C = 2 * Math.PI * R;
  return <svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="Unit availability">
    <circle cx="70" cy="70" r={R} fill="none" stroke="var(--c-border)" strokeWidth="18" />
    {parts.map(([k, v]) => { const len = (v / total) * C; const el = <circle key={k} cx="70" cy="70" r={R} fill="none" stroke={COL[k]} strokeWidth="18" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />; acc += len; return el; })}
    <text x="70" y="68" textAnchor="middle" fontSize="24" fontWeight="800" fill="var(--c-text)">{t.total}</text><text x="70" y="86" textAnchor="middle" fontSize="10" fill="var(--c-text-muted)">Total units</text>
  </svg>;
}

export function InventoryDashboard() {
  const { can } = useApp(); const [pid, setPid] = useState(''); const l = useLoad<any>(`/crm/inventory/overview${pid ? `?project_id=${pid}` : ''}`, [pid]); const d = l.data; const t = d?.totals;
  const tiles: [string, any, number | string, string, string][] = t ? [
    ['Total units', I.Layers, t.total, '', 'var(--c-secondary)'], ['Available', I.CircleCheck, t.available, pct(t.available, t.total), COL.available], ['On hold', I.PauseCircle, t.hold, pct(t.hold, t.total), COL.hold],
    ['Booked', I.Bookmark, t.booked, pct(t.booked, t.total), COL.booked], ['Sold', I.Handshake, t.sold, pct(t.sold, t.total), COL.sold], ['Booked + sold value', I.TrendingUp, crore(t.sold_value), `unsold ${crore(t.unsold_value)}`, 'var(--c-accent)']] : [];
  const actions: [string, any, string, boolean][] = [['Add unit', I.Plus, '/crm/units/', can('crm.inventory.manage')], ['Bulk upload', I.Upload, '/crm/units/', can('crm.inventory.manage')], ['Update price', I.IndianRupee, '/crm/prices/', can('crm.inventory.manage') || can('crm.price.approve')],
    ['Hold a unit', I.PauseCircle, '/crm/inventory/', can('crm.inventory')], ['Create booking', I.CalendarPlus, '/crm/bookings/', can('crm.bookings')], ['Site plan & 3D', I.Map, '/crm/plans/', can('crm.inventory')]];
  return <>
    <PageHead title="Inventory overview" sub="Units, availability and value across all projects – live from the inventory.">
      <select value={pid} onChange={e => setPid(e.target.value)}><option value="">All projects</option>{(d?.projects ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    </PageHead>
    <ErrorBox e={l.error} />
    {t && <>
      <div className="inv-tiles mb">{tiles.map(([label, Ic, v, sub, c]) => <div key={label} className="inv-tile" style={{ ['--tc' as any]: c }}><div className="inv-ic"><Ic size={20} /></div><div><div className="small muted">{label}</div><div className="inv-v">{v}</div>{sub && <div className="small" style={{ color: c }}>{sub}</div>}</div></div>)}</div>
      <div className="grid mb" style={{ gridTemplateColumns: 'minmax(260px,1fr) minmax(0,2fr)', gap: 14 }}>
        <div className="card"><div className="card-h"><h3>Unit availability</h3></div><div className="card-b row" style={{ gap: 16, alignItems: 'center', flexWrap: 'wrap' }}><Donut t={t} />
          <div>{(['available', 'hold', 'booked', 'sold'] as const).map(k => <div key={k} className="row small" style={{ gap: 8, margin: '6px 0' }}><span style={{ width: 10, height: 10, borderRadius: 5, background: COL[k], display: 'inline-block' }} /><span style={{ minWidth: 70, textTransform: 'capitalize' }}>{k === 'hold' ? 'On hold' : k}</span><b>{t[k]}</b><span className="muted">{pct(t[k], t.total)}</span></div>)}
            {t.hold_ending > 0 && <div className="small mt" style={{ color: COL.hold }}>{`${t.hold_ending} hold(s) end within a day`}</div>}</div></div></div>
        <div className="card"><div className="card-h"><h3>Project-wise inventory</h3></div><div className="card-b"><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Project</th><th>Total</th><th>Available</th><th>Hold</th><th>Booked</th><th>Sold</th><th /></tr></thead><tbody>
          {d.projects.map((p: any) => <tr key={p.id}><td><div className="row" style={{ gap: 8 }}>{p.cover_file_id || p.logo_file_id ? <img src={fileUrl(p.cover_file_id ?? p.logo_file_id)} alt="" style={{ width: 40, height: 28, objectFit: 'cover', borderRadius: 4 }} /> : <I.Building2 size={18} />}<div><b>{p.name}</b><div className="small muted">{p.location ?? p.crm_type ?? ''}</div></div></div></td>
            <td>{p.total}</td><td style={{ color: COL.available, fontWeight: 700 }}>{p.available}</td><td style={{ color: COL.hold, fontWeight: 700 }}>{p.hold}</td><td style={{ color: COL.booked, fontWeight: 700 }}>{p.booked}</td><td style={{ color: COL.sold, fontWeight: 700 }}>{p.sold}</td>
            <td><span className="row" style={{ gap: 4 }}><Link className="btn sm" href={`/crm/inventory/?project=${p.id}`}>View<I.ArrowRight size={13} /></Link>{can('crm.bookings', 'crm.receipts') && <Link className="btn sm" href={`/crm/bookings/?project=${p.id}`}>Bookings</Link>}</span></td></tr>)}
          {!d.projects.length && <tr><td colSpan={7} className="muted">No units yet.</td></tr>}</tbody></table></div></div></div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 14 }}>
        <div className="card"><div className="card-h"><h3><I.Zap size={16} style={{ verticalAlign: -3 }} /> Quick actions</h3></div><div className="card-b"><div className="inv-actions">
          {actions.filter(a => a[3]).map(([label, Ic, href]) => <Link key={label} href={href} className="inv-act"><Ic size={20} /><span>{label}</span></Link>)}
          {can('crm.inventory') && <button className="inv-act" onClick={() => download(`/crm/inventory/export${pid ? `?project_id=${pid}` : ''}`, 'inventory.xlsx')}><I.FileSpreadsheet size={20} /><span>Inventory report</span></button>}
        </div></div></div>
        <div className="card"><div className="card-h"><h3>Recent activity</h3></div><div className="card-b">
          {d.recent.map((h: any) => <div key={h.id} className="kv small"><span><b>{`${h.project ?? ''} ${h.label ?? ''}`.trim()}</b> – {String(h.action).replace(/_/g, ' ')}{h.by_name ? ` · ${h.by_name}` : ''}</span><span className="muted">{fmtDT(h.at)}</span></div>)}
          {!d.recent.length && <div className="muted small">No changes yet.</div>}</div></div>
      </div></>}
  </>;
}
