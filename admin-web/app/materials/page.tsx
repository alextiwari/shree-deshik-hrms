'use client';
import { useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { ResourceTable } from '@/components/ResourcePage';
import { Badge, ErrorBox, Modal, PageHead, Selfie, Tabs, useLoad, useToast } from '@/components/ui';
import { download, fmtDate, fmtDT, inr, post, today, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const KIND: Record<string, [string, string]> = { in: ['IN (purchase)', 'b-green'], used: ['USED at site', 'b-orange'], out: ['OUT / return', 'b-amber'], transfer: ['TRANSFER', 'b-blue'], adjust: ['ADJUST', 'plain'] };
const num = (n: any) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 });

function Entry({ kind, sites, mats, preset, onClose, onSaved }: any) {
  const [v, setV] = useState<any>({ kind, movement_date: today(), ...preset }); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const set = (k: string, x: any) => setV({ ...v, [k]: x });
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body: any = { ...v, quantity: Number(v.quantity), rate: v.rate === '' || v.rate == null ? undefined : Number(v.rate) };
      for (const k of ['photo', 'bill']) if (v[k]) { body[`${k}_file_id`] = (await upload<any>('/materials/files', v[k])).id; delete body[k]; }
      await post('/materials/movements', body); onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const siteSel = (k: string, label: string) => <div className="fld"><label>{label} <span className="req">*</span></label><select value={v[k] ?? ''} onChange={e => set(k, Number(e.target.value))}><option value="">Select site…</option>{sites.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>;
  const m = mats.find((x: any) => x.id === v.material_id);
  return <Modal title={<>{KIND[kind][0]}</>} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save & notify'}</button></>}>
    <ErrorBox e={err} />
    <div className="form">
      <div className="fld"><label>Material <span className="req">*</span></label><select value={v.material_id ?? ''} onChange={e => set('material_id', Number(e.target.value))}><option value="">Select…</option>{mats.filter((x: any) => x.is_active).map((x: any) => <option key={x.id} value={x.id}>{x.name} ({x.unit})</option>)}</select></div>
      {kind === 'transfer' ? <>{siteSel('from_site_id', 'From site')}{siteSel('to_site_id', 'To site')}</> : siteSel('site_id', 'Site')}
      <div className="fld"><label>Quantity {m ? `(${m.unit})` : ''} <span className="req">*</span></label><input type="number" step="any" value={v.quantity ?? ''} onChange={e => set('quantity', e.target.value)} placeholder={kind === 'adjust' ? '+20 or -5' : ''} /></div>
      <div className="fld"><label>Date</label><input type="date" value={v.movement_date} onChange={e => set('movement_date', e.target.value)} /></div>
      {kind === 'in' && <><div className="fld"><label>Supplier</label><input value={v.supplier ?? ''} onChange={e => set('supplier', e.target.value)} /></div>
        <div className="fld"><label>Rate per {m?.unit ?? 'unit'} (₹)</label><input type="number" step="any" value={v.rate ?? ''} onChange={e => set('rate', e.target.value)} /></div>
        <div className="fld"><label>Bill no.</label><input value={v.bill_no ?? ''} onChange={e => set('bill_no', e.target.value)} /></div>
        <div className="fld"><label>Bill photo / PDF</label><input type="file" accept="image/*,application/pdf" onChange={e => set('bill', e.target.files?.[0])} /></div></>}
      {kind === 'transfer' && <><div className="fld"><label>Vehicle no.</label><input value={v.vehicle_no ?? ''} onChange={e => set('vehicle_no', e.target.value)} placeholder="GJ15 AB 1234" /></div>
        <div className="fld"><label>Driver</label><input value={v.driver_name ?? ''} onChange={e => set('driver_name', e.target.value)} /></div></>}
      <div className="fld"><label>Photo</label><input type="file" accept="image/*" onChange={e => set('photo', e.target.files?.[0])} /></div>
      <div className="fld full"><label>Note {kind === 'adjust' && <span className="req">*</span>}</label><textarea value={v.note ?? ''} onChange={e => set('note', e.target.value)} placeholder={kind === 'used' ? 'e.g. Slab casting, 3rd floor' : kind === 'adjust' ? 'Reason for correction (stock count)' : ''} /></div>
    </div>
    <div className="note small mt">Founder, Director, Admin, Manager and Accountant get a notification for this entry.{kind === 'transfer' ? ' The stock leaves the sending site now and is added to the receiving site when its supervisor confirms receipt.' : ''}</div>
  </Modal>;
}

function Receive({ mv, onClose, onSaved }: any) {
  const [q, setQ] = useState<any>(mv.quantity); const [note, setNote] = useState(''); const [err, setErr] = useState<any>(null);
  return <Modal title={`Receive ${mv.movement_no}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={async () => { try { await post(`/materials/movements/${mv.id}/receive`, { received_qty: Number(q), received_note: note || undefined }); onSaved(); } catch (e) { setErr(e); } }}>Confirm received</button></>}>
    <ErrorBox e={err} /><p><b>{num(mv.quantity)} {mv.unit} {mv.material}</b> from <b>{mv.from_site}</b> to <b>{mv.to_site}</b>{mv.vehicle_no ? ` · ${mv.vehicle_no}` : ''}</p>
    <div className="form"><div className="fld"><label>Quantity received</label><input type="number" step="any" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="fld full"><label>Note {Number(q) < Number(mv.quantity) && <span className="req">* (why less?)</span>}</label><textarea value={note} onChange={e => setNote(e.target.value)} /></div></div>
  </Modal>;
}

function Materials() {
  const { can } = useApp(); const toast = useToast();
  const [tab, setTab] = useState('stock'); const [entry, setEntry] = useState<any>(null); const [recv, setRecv] = useState<any>(null); const [siteF, setSiteF] = useState<string>('');
  const stock = useLoad<any[]>('/materials/stock'); const mats = useLoad<any[]>('/m/materials');
  const mv = useLoad<any[]>(tab === 'moves' || tab === 'transit' ? `/materials/movements?${tab === 'transit' ? 'status=in_transit' : ''}${siteF ? `&site_id=${siteF}` : ''}` : null, [tab, siteF]);
  const [from, setFrom] = useState(today().slice(0, 8) + '01'); const [to, setTo] = useState(today());
  const rep = useLoad<any>(tab === 'report' ? `/materials/report?from=${from}&to=${to}` : null, [tab, from, to]);
  const sites = stock.data ?? []; const write = can('materials.write');
  const transit = sites.reduce((a, s) => a + (s.incoming_transfers ?? 0), 0); const low = sites.reduce((a, s) => a + (s.low_count ?? 0), 0);
  const reload = () => { stock.reload(); mv.reload(); };
  const allMaterials = useMemo(() => { const m = new Map<number, any>(); sites.forEach(s => s.items.forEach((i: any) => m.set(i.material_id, i))); return [...m.values()]; }, [sites]);
  return <>
    <PageHead title="Material Stock" sub="Stock at every site · IN, used, transfers between sites with receipt confirmation · every entry notifies Founder, Director, Admin, Manager & Accountant">
      {write && <><button className="btn" onClick={() => setEntry({ kind: 'in' })}><I.PackagePlus size={15} />Material IN</button><button className="btn" onClick={() => setEntry({ kind: 'used' })}><I.HardHat size={15} />Used at site</button>
        <button className="btn primary" onClick={() => setEntry({ kind: 'transfer' })}><I.ArrowLeftRight size={15} />Transfer site → site</button></>}
    </PageHead>
    {(transit > 0 || low > 0) && <div className="row mb" style={{ gap: 8 }}>{transit > 0 && <Badge c="b-blue">{transit} transfer(s) waiting for receipt</Badge>}{low > 0 && <Badge c="b-red">{low} item(s) below minimum stock</Badge>}</div>}
    <Tabs tabs={[['stock', 'Stock by site'], ['matrix', 'All sites (table)'], ['transit', `In transit${transit ? ` (${transit})` : ''}`], ['moves', 'All entries'], ['report', 'Report'], ['items', 'Material list']]} value={tab} onChange={setTab} />
    {tab === 'stock' && <div className="grid g2">{sites.map(s => <div key={s.id} className="card"><div className="card-h"><h3><I.MapPin size={15} style={{ verticalAlign: -2 }} /> {s.name}</h3><span className="muted small">{s.project_name ?? ''}{s.address ? ` · ${s.address}` : ''}</span></div>
      <div className="card-b">{s.items.length === 0 ? <div className="muted small">No material at this site yet.</div> : s.items.map((i: any) => <div key={i.material_id} className="kv"><span>{i.name} {i.low && <Badge c="b-red">low</Badge>}</span><b style={{ color: i.low ? 'var(--c-danger)' : undefined }}>{num(i.qty)} {i.unit}</b></div>)}
        {s.incoming_transfers > 0 && <div className="mt"><Badge c="b-blue">{s.incoming_transfers} incoming transfer(s)</Badge></div>}
        {write && <div className="row mt" style={{ gap: 6 }}><button className="btn sm" onClick={() => setEntry({ kind: 'in', preset: { site_id: s.id } })}>IN</button><button className="btn sm" onClick={() => setEntry({ kind: 'used', preset: { site_id: s.id } })}>Used</button><button className="btn sm" onClick={() => setEntry({ kind: 'transfer', preset: { from_site_id: s.id } })}>Send to other site</button></div>}</div></div>)}</div>}
    {tab === 'matrix' && <div className="card tbl-wrap"><table className="tbl"><thead><tr><th>Material</th>{sites.map(s => <th key={s.id} className="num">{s.name}</th>)}<th className="num">Total</th></tr></thead><tbody>
      {allMaterials.map(m => { const q = sites.map(s => s.items.find((i: any) => i.material_id === m.material_id)?.qty ?? 0); return <tr key={m.material_id}><td><b>{m.name}</b> <span className="muted small">{m.unit}</span></td>{q.map((x, k) => <td key={k} className="num">{x ? num(x) : '—'}</td>)}<td className="num"><b>{num(q.reduce((a, b) => a + b, 0))}</b></td></tr>; })}
      {!allMaterials.length && <tr><td colSpan={sites.length + 2} className="empty">No stock yet — add a Material IN entry.</td></tr>}</tbody></table></div>}
    {(tab === 'moves' || tab === 'transit') && <div className="card"><DataTable rows={mv.data} loading={mv.loading} exportName="material-entries" filters={<select className="btn" value={siteF} onChange={e => setSiteF(e.target.value)}><option value="">All sites</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
      cols={[{ key: 'movement_no', label: 'No.', render: r => <span className="mono small">{r.movement_no}</span> }, { key: 'movement_date', label: 'Date', render: r => fmtDate(r.movement_date) },
        { key: 'kind', label: 'Type', render: r => <Badge c={KIND[r.kind][1]}>{KIND[r.kind][0]}</Badge> }, { key: 'material', label: 'Material', render: r => <b>{r.material}</b> },
        { key: 'quantity', label: 'Qty', num: true, render: r => `${num(r.quantity)} ${r.unit}` },
        { key: 'site', label: 'Site / route', render: r => r.kind === 'transfer' ? <>{r.from_site} <I.ArrowRight size={12} /> {r.to_site}</> : r.site },
        { key: 'status', label: 'Status', render: r => r.kind !== 'transfer' ? (r.status === 'cancelled' ? <Badge s="cancelled" /> : <span className="muted small">done</span>) : r.status === 'in_transit' ? <Badge c="b-amber">in transit</Badge> : r.status === 'received' ? <span><Badge c="b-green">received {num(r.received_qty)}</Badge>{Number(r.received_qty) < Number(r.quantity) && <div className="small" style={{ color: 'var(--c-danger)' }}>short {num(Number(r.quantity) - Number(r.received_qty))}: {r.received_note}</div>}</span> : <Badge s={r.status} /> },
        { key: 'detail', label: 'Details', sort: false, render: r => <span className="small">{[r.supplier, r.amount ? inr(r.amount) : null, r.vehicle_no, r.driver_name, r.note].filter(Boolean).join(' · ')}</span> },
        { key: 'photo', label: '', sort: false, render: r => <div className="row" style={{ gap: 4 }}><Selfie id={r.photo_file_id} label="Photo" /><Selfie id={r.bill_file_id} label="Bill" /></div> },
        { key: 'by', label: 'By', render: r => <span className="small">{r.created_by_name?.trim() || r.created_by_email}<div className="muted">{fmtDT(r.created_at)}</div></span> },
        { key: 'a', label: '', sort: false, render: r => r.kind === 'transfer' && r.status === 'in_transit' && write ? <button className="btn sm primary" onClick={() => setRecv(r)}>Receive</button> : null }]} empty={tab === 'transit' ? 'No transfers waiting' : 'No entries yet'} /></div>}
    {tab === 'report' && <div className="card"><div className="card-h"><h3>Stock report</h3><div className="row" style={{ gap: 6, marginLeft: 'auto' }}><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><input type="date" value={to} onChange={e => setTo(e.target.value)} />
      <button className="btn sm" onClick={() => download(`/materials/report?from=${from}&to=${to}&format=xlsx`)}><I.FileSpreadsheet size={14} />Excel</button></div></div>
      <DataTable rows={rep.data?.rows} loading={rep.loading} exportName="material-report" cols={[{ key: 'site', label: 'Site' }, { key: 'material', label: 'Material', render: r => <b>{r.material}</b> }, { key: 'unit', label: 'Unit' },
        ...['opening', 'purchased', 'received', 'used_out', 'sent', 'adjusted', 'closing'].map(k => ({ key: k, label: k.replace('_', ' / '), num: true, render: (r: any) => k === 'closing' ? <b>{num(r[k])}</b> : num(r[k]) }))]} /></div>}
    {tab === 'items' && <ResourceTable resource="materials" title="Material" writePerm={['materials.manage']} canDelete={false}
      cols={[{ key: 'name', label: 'Material', render: r => <b>{r.name}</b> }, { key: 'unit', label: 'Unit' }, { key: 'category', label: 'Category' }, { key: 'min_stock', label: 'Minimum stock (alert)', num: true }, { key: 'is_active', label: 'Active', render: r => r.is_active ? <Badge c="b-green">active</Badge> : <Badge c="plain">off</Badge> }]}
      fields={[{ name: 'name', label: 'Material name', required: true }, { name: 'unit', label: 'Unit (bag, kg, nos, brass, ton…)', required: true }, { name: 'category', label: 'Category' }, { name: 'min_stock', label: 'Minimum stock per site (low-stock alert)', type: 'number' }, { name: 'is_active', label: 'Active', type: 'bool' }]} defaults={{ unit: 'nos', is_active: true, min_stock: 0 }} />}
    {entry && <Entry kind={entry.kind} preset={entry.preset} sites={sites} mats={mats.data ?? []} onClose={() => setEntry(null)} onSaved={() => { setEntry(null); toast('Saved · notification sent'); reload(); }} />}
    {recv && <Receive mv={recv} onClose={() => setRecv(null)} onSaved={() => { setRecv(null); toast('Received · stock updated'); reload(); }} />}
  </>;
}
export default function Page() { return <AdminPage><Materials /></AdminPage>; }
