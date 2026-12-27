'use client';
/** Issue #41 — bookings dashboard, customer edit (one / bulk), possession checklist, PDF maker with approval, digital handover, buyer side. */
import { BulkDeals } from './BulkTools';
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { CallBtns, Pbar } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { del, download, fileUrl, fmtDate, fmtDT, inr, patch, post, put, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(1)} L` : inr(x); };
const HS: Record<string, [string, string]> = { not_started: ['b-gray', 'Not started'], in_progress: ['b-blue', 'In progress'], ready: ['b-amber', 'Ready'], handed_over: ['b-green', 'Handed over'] };
const CAT: Record<string, string> = { legal: 'Property / legal', accounts: 'Payment / accounts', handover: 'Handover' };
const FIELDS: [string, string, string][] = [['buyer_name', 'Name', 'text'], ['phone', 'Mobile', 'tel'], ['buyer_email', 'Email', 'email'], ['buyer_address', 'Address', 'text'], ['buyer_dob', 'Date of birth', 'date'], ['buyer_anniversary', 'Anniversary', 'date'], ['remarks', 'Remarks', 'text']];

/** One customer: edit permitted fields; history of every change. */
export function CustomerEdit({ id, onSaved }: { id: number; onSaved?: () => void }) {
  const C = useLoad<any>(`/crm/customers/${id}`, [id]); const toast = useToast(); const [v, setV] = useState<any>(null); const [err, setErr] = useState<any>(null); const [hist, setHist] = useState(false);
  useEffect(() => { if (C.data) setV(Object.fromEntries([...FIELDS.map(([k]) => [k, C.data[k] ?? '']), ['owner_user_id', C.data.owner_user_id ?? '']])); }, [C.data]);
  if (C.error) return <ErrorBox e={C.error} />; if (!C.data || !v) return null; const can = (k: string) => C.data.can_edit.includes(k);
  if (!C.data.can_edit.length) return null;
  const save = async () => {
    setErr(null); const body: any = {}; for (const [k] of [...FIELDS, ['owner_user_id']]) if (can(k) && String(v[k] ?? '') !== String(C.data[k] ?? '')) body[k] = k === 'owner_user_id' ? Number(v[k]) : v[k];
    if (!Object.keys(body).length) return toast('Nothing changed');
    try { const r = await patch(`/crm/customers/${id}`, body); toast(r.warnings?.length ? `Saved ✓ – ${r.warnings[0]}` : 'Saved ✓'); C.reload(); onSaved?.(); } catch (e) { setErr(e); }
  };
  return <div className="card card-in mt"><div className="row"><h3 style={{ margin: 0 }}>Customer details</h3><span className="right" /><button className="btn sm" onClick={() => setHist(!hist)}><I.History size={13} />Changes ({C.data.history.length})</button></div>
    <ErrorBox e={err} />
    <div className="form mt">{FIELDS.map(([k, l, t]) => <div key={k} className={`fld${k === 'buyer_address' || k === 'remarks' ? ' full' : ''}`}><label>{l}</label><input type={t} disabled={!can(k)} value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} />{!can(k) && <div className="small muted">Only a sales manager can change this</div>}</div>)}
      {can('owner_user_id') && <div className="fld"><label>Sales person</label><select value={v.owner_user_id} onChange={e => setV({ ...v, owner_user_id: e.target.value })}><option value="">—</option>{C.data.people?.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}</div>
    <div className="row mt"><button className="btn primary" onClick={save}><I.Save size={14} />Save customer</button><span className="small muted">Price, payments and instalments are not changed here.</span></div>
    {hist && <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>When</th><th>Field</th><th>Old</th><th>New</th><th>By</th></tr></thead><tbody>
      {C.data.history.map((h: any) => <tr key={h.id}><td className="small">{fmtDT(h.at)}{h.batch_id && <div className="muted">bulk {h.batch_id}</div>}</td><td>{FIELDS.find(f => f[0] === h.field)?.[1] ?? (h.field === 'owner_user_id' ? 'Sales person' : h.field)}</td><td className="small">{h.old_value ?? '—'}</td><td className="small">{h.new_value ?? '—'}</td><td className="small">{h.by_email}</td></tr>)}
      {!C.data.history.length && <tr><td colSpan={5} className="muted">No changes yet.</td></tr>}</tbody></table></div>}
  </div>;
}

/** Possession: checklist, handover (keys, meters), snags, PDF maker, documents with view history. */
export function PossessionPanel({ id, onChanged }: { id: number; onChanged?: () => void }) {
  const { can } = useApp(); const P = useLoad<any>(`/crm/bookings/${id}/possession`, [id]); const toast = useToast(); const [err, setErr] = useState<any>(null);
  const [hv, setHv] = useState<any>(null); const [sn, setSn] = useState<any>(null);
  const x = P.data; if (P.error) return <ErrorBox e={P.error} />; if (!x) return null;
  const pos = can('crm.possession', 'crm.leads.all'); const acc = can('crm.receipts');
  const run = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); P.reload(); onChanged?.(); } catch (e) { setErr(e); } };
  const setItem = (it: any, status: string) => run(() => put(`/crm/bookings/${id}/possession/${it.id}`, { status }), 'Saved ✓');
  const h = x.handover; const s = x.summary;
  return <div className="card card-in mt">
    <div className="row"><h3 style={{ margin: 0 }}>Possession & handover</h3><Badge c={HS[h.status][0]}>{HS[h.status][1]}</Badge><span className="small muted">Required {s.required_done}/{s.required} · all {s.done}/{s.total} · open snags {s.open_snags}</span></div>
    <ErrorBox e={err} />
    {!x.items.length && <div className="note mt">No checklist for this project yet. A sales manager sets it in Bookings → Possession → Checklist.</div>}
    {(['legal', 'accounts', 'handover'] as const).map(c => { const its = x.items.filter((i: any) => i.category === c); if (!its.length) return null;
      return <div key={c} className="mt"><b className="small">{CAT[c]}</b>{its.map((it: any) => <div key={it.id} className="kv">
        <span>{it.status === 'done' ? <I.CheckCircle2 size={14} color="var(--c-success)" /> : it.status === 'na' ? <I.MinusCircle size={14} color="var(--c-muted)" /> : <I.Circle size={14} />} {it.title}
          {it.requirement === 'required' && <Badge c="b-amber">required</Badge>}{!it.buyer_visible && <span className="small muted"> · staff only</span>}{it.note && <span className="small muted"> · {it.note}</span>}</span>
        {(pos || (acc && c === 'accounts')) ? <select value={it.status} onChange={e => setItem(it, e.target.value)}><option value="pending">Pending</option><option value="done">Done</option>{it.requirement !== 'required' && <option value="na">Not applicable</option>}</select> : <span className="small">{it.status}</span>}
      </div>)}</div>; })}
    <div className="grid g2 mt">
      <div><b className="small">Keys & meters</b>
        {(h.keys ?? []).map((k: any, i: number) => <div key={i} className="kv"><span>🔑 {k.label}</span><b>{k.count}</b></div>)}
        {(h.meters ?? []).map((m: any, i: number) => <div key={i} className="kv"><span>⚡ {m.kind} {m.number}</span><b>{m.reading}</b></div>)}
        {!h.keys?.length && !h.meters?.length && <div className="small muted">Not entered yet.</div>}
        <div className="small mt">{h.planned_on && <>Planned {fmtDate(h.planned_on)} · </>}{h.handed_over_on && <>Handed over {fmtDate(h.handed_over_on)} · </>}{h.customer_ack_at ? <b style={{ color: 'var(--c-success)' }}>Buyer confirmed {fmtDT(h.customer_ack_at)}</b> : 'Buyer has not confirmed yet'}</div>
        {pos && <button className="btn sm mt" onClick={() => setHv({ status: h.status, planned_on: h.planned_on?.slice(0, 10) ?? '', keys: h.keys?.length ? h.keys : [{ label: 'Main door', count: 2 }], meters: h.meters?.length ? h.meters : [{ kind: 'Electricity', number: '', reading: '' }], note: h.note ?? '' })}><I.Pencil size={12} />Update handover</button>}</div>
      <div><b className="small">Snags / defects</b>
        {x.snags.map((g: any) => <div key={g.id} className="kv"><span>{g.photo_file_id && <a href={fileUrl(g.photo_file_id)} target="_blank" rel="noreferrer"><I.Image size={13} /></a>} {g.title}{g.location && <span className="small muted"> · {g.location}</span>}{g.raised_by_customer && <Badge c="b-blue">buyer</Badge>}{g.fixed_note && <div className="small muted">{g.fixed_note}</div>}</span>
          {pos ? <select value={g.status} onChange={e => { const note = e.target.value !== 'open' ? prompt('What was done? (optional)') ?? undefined : undefined; run(() => patch(`/crm/snags/${g.id}`, { status: e.target.value, fixed_note: note || undefined }), 'Saved ✓'); }}><option value="open">Open</option><option value="fixed">Fixed</option><option value="closed">Closed</option></select> : <Badge c={g.status === 'open' ? 'b-red' : 'b-green'}>{g.status}</Badge>}</div>)}
        {!x.snags.length && <div className="small muted">No snags.</div>}
        {pos && (sn ? <div className="row mt" style={{ gap: 4, flexWrap: 'wrap' }}><input placeholder="What is wrong?" value={sn.title} onChange={e => setSn({ ...sn, title: e.target.value })} /><input placeholder="Where" value={sn.location} onChange={e => setSn({ ...sn, location: e.target.value })} style={{ width: 110 }} />
          <input type="file" accept="image/*" onChange={e => setSn({ ...sn, file: e.target.files?.[0] })} style={{ width: 170 }} />
          <button className="btn sm primary" disabled={!sn.title} onClick={() => run(async () => { if (sn.file) await upload(`/crm/bookings/${id}/snags`, sn.file, { title: sn.title, location: sn.location || undefined }); else await post(`/crm/bookings/${id}/snags`, { title: sn.title, location: sn.location || undefined }); setSn(null); }, 'Snag added')}>Add</button></div>
          : <button className="btn sm mt" onClick={() => setSn({ title: '', location: '' })}><I.Plus size={12} />Add snag</button>)}</div>
    </div>
    <div className="mt"><b className="small">Make a PDF from the records</b><div className="row wrap mt" style={{ gap: 6 }}>
      {x.kinds.map((k: any) => <button key={k.kind} className="btn sm" onClick={() => run(async () => { const r = await post(`/crm/bookings/${id}/generate`, { kind: k.kind }); if (r.status === 'pending') toast('Sent for approval'); }, x.approval_kinds.includes(k.kind) ? 'Requested ✓' : 'Made ✓')}>
        <I.FileText size={13} />{k.title}{x.approval_kinds.includes(k.kind) && <I.ShieldCheck size={12} />}</button>)}</div>
      <div className="small muted mt">Documents with <I.ShieldCheck size={11} /> need approval by a Founder / Director / Admin before they are issued to the buyer.</div>
      {x.generated.length > 0 && <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Document</th><th>Status</th><th>Asked by</th><th></th></tr></thead><tbody>
        {x.generated.map((g: any) => <tr key={g.id}><td>{x.kinds.find((k: any) => k.kind === g.kind)?.title}<div className="small muted">{g.doc_no ?? ''}</div></td>
          <td><Badge c={g.status === 'issued' ? 'b-green' : g.status === 'rejected' ? 'b-red' : 'b-amber'}>{g.status === 'pending' ? 'Waiting approval' : g.status}</Badge>{g.reject_reason && <div className="small muted">{g.reject_reason}</div>}</td>
          <td className="small">{g.requested_by_email}<div className="muted">{fmtDT(g.requested_at)}</div></td>
          <td>{g.file_id ? <a className="btn sm" href={fileUrl(g.file_id)} target="_blank" rel="noreferrer"><I.Eye size={12} /></a> : g.status === 'pending' && can('crm.docs.approve') ? <DecideButtons id={g.id} onDone={P.reload} /> : null}</td></tr>)}</tbody></table></div>}</div>
    <div className="mt"><b className="small">Buyer documents (view history)</b>{x.documents.map((d: any) => <div key={d.id} className="kv"><span><a href={fileUrl(d.file_id)} target="_blank" rel="noreferrer">{d.title}</a>{!d.visible_to_buyer && <span className="small muted"> · staff only</span>}</span><span className="small muted">{d.views ? `opened ${d.views}× · last ${fmtDT(d.last_viewed)}` : 'not opened yet'}</span></div>)}
      {!x.documents.length && <div className="small muted">No documents yet.</div>}</div>
    {hv && <Modal title="Update handover" onClose={() => setHv(null)} footer={<button className="btn primary" onClick={() => run(async () => { await put(`/crm/bookings/${id}/handover`, { ...hv, planned_on: hv.planned_on || undefined, note: hv.note || undefined }); setHv(null); }, 'Saved ✓')}><I.Save size={14} />Save</button>}>
      <div className="form"><div className="fld"><label>Status</label><select value={hv.status} onChange={e => setHv({ ...hv, status: e.target.value })}>{Object.entries(HS).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}</select><div className="small muted">"Handed over" needs every required item done and no open snag</div></div>
        <div className="fld"><label>Planned on</label><input type="date" value={hv.planned_on} onChange={e => setHv({ ...hv, planned_on: e.target.value })} /></div></div>
      <b className="small">Keys</b>{hv.keys.map((k: any, i: number) => <div key={i} className="row mt" style={{ gap: 4 }}><input value={k.label} placeholder="Key" onChange={e => setHv({ ...hv, keys: hv.keys.map((y: any, j: number) => j === i ? { ...y, label: e.target.value } : y) })} /><input type="number" style={{ width: 80 }} value={k.count} onChange={e => setHv({ ...hv, keys: hv.keys.map((y: any, j: number) => j === i ? { ...y, count: e.target.value } : y) })} /><button className="btn sm" onClick={() => setHv({ ...hv, keys: hv.keys.filter((_: any, j: number) => j !== i) })}><I.X size={12} /></button></div>)}
      <button className="btn sm mt" onClick={() => setHv({ ...hv, keys: [...hv.keys, { label: '', count: 1 }] })}><I.Plus size={12} />Key</button>
      <div className="mt"><b className="small">Meters</b></div>{hv.meters.map((m: any, i: number) => <div key={i} className="row mt" style={{ gap: 4 }}>{(['kind', 'number', 'reading'] as const).map(f => <input key={f} placeholder={f === 'kind' ? 'Electricity / water / gas' : f === 'number' ? 'Meter no.' : 'Reading'} value={m[f]} onChange={e => setHv({ ...hv, meters: hv.meters.map((y: any, j: number) => j === i ? { ...y, [f]: e.target.value } : y) })} />)}<button className="btn sm" onClick={() => setHv({ ...hv, meters: hv.meters.filter((_: any, j: number) => j !== i) })}><I.X size={12} /></button></div>)}
      <button className="btn sm mt" onClick={() => setHv({ ...hv, meters: [...hv.meters, { kind: '', number: '', reading: '' }] })}><I.Plus size={12} />Meter</button>
      <div className="fld mt"><label>Note</label><input value={hv.note} onChange={e => setHv({ ...hv, note: e.target.value })} /></div>
    </Modal>}
  </div>;
}

function DecideButtons({ id, onDone }: { id: number; onDone: () => void }) {
  const toast = useToast(); const [err, setErr] = useState<any>(null);
  const go = async (decision: string) => { const reason = decision === 'reject' ? prompt('Why is it rejected?') : undefined; if (decision === 'reject' && !reason) return;
    try { await post(`/crm/generated-docs/${id}/decide`, { decision, reason }); toast(decision === 'approve' ? 'Approved and issued ✓' : 'Rejected'); onDone(); } catch (e: any) { setErr(e); toast(e.message ?? 'Failed'); } };
  return <span className="row" style={{ gap: 4 }}><button className="btn sm success" onClick={() => go('approve')}><I.Check size={12} />Approve</button><button className="btn sm" onClick={() => go('reject')}><I.X size={12} /></button>{err && <span className="small" style={{ color: 'var(--c-danger)' }}>{err.message}</span>}</span>;
}

/** Bulk update: chosen rows (table) or a filled Excel → preview → confirm → result + error report. */
function BulkUpdate({ projectId, selected, onClose, onDone }: { projectId: string; selected: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const [mode, setMode] = useState(selected.length ? 'table' : 'excel'); const [vals, setVals] = useState<any>({}); const [pv, setPv] = useState<any>(null); const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const preview = async (file?: File) => { setErr(null); setBusy(true); setRes(null);
    try { if (file) setPv(await upload('/crm/customers-bulk/preview', file));
      else { const fields = Object.fromEntries(Object.entries(vals).filter(([, v]) => v !== '' && v != null)); if (!Object.keys(fields).length) throw new Error('Fill at least one field');
        setPv(await post('/crm/customers-bulk/preview', { rows: selected.map(r => ({ booking_id: r.id, ...fields })) })); }
    } catch (e) { setErr(e); } finally { setBusy(false); } };
  const apply = async () => { setErr(null); setBusy(true); try { const r = await post('/crm/customers-bulk/apply', { rows: pv.source_rows, confirm: true }); setRes(r); toast(`${r.saved} saved`); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const errorCsv = (rows: any[]) => { const csv = ['Row,Booking ID,Unit,Errors', ...rows.map(r => [r.row, r.booking_id ?? '', r.unit ?? '', `"${r.errors.join('; ').replace(/"/g, '""')}"`].join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'customer-update-errors.csv'; a.click(); };
  return <Modal size="xl" title="Update customers in bulk" onClose={onClose}
    footer={pv && !res ? <><span className="small">{pv.valid} will change · {pv.invalid} with errors · {pv.unchanged} unchanged</span>{pv.invalid > 0 && <button className="btn" onClick={() => errorCsv(pv.rows.filter((r: any) => r.errors.length))}><I.Download size={14} />Error report</button>}<button className="btn primary" disabled={!pv.valid || busy} onClick={apply}><I.Check size={14} />Confirm {pv.valid} change{pv.valid === 1 ? '' : 's'}</button></> : null}>
    <ErrorBox e={err} />
    {!pv && <><Tabs tabs={[['table', `Selected rows (${selected.length})`], ['excel', 'Excel']]} value={mode} onChange={setMode} />
      {mode === 'table' && (selected.length ? <><div className="small muted mt">The same value goes to every selected customer. Leave empty to keep as is.</div>
        <div className="form mt">{FIELDS.filter(([k]) => !['buyer_name', 'phone'].includes(k)).map(([k, l, t]) => <div key={k} className="fld"><label>{l}</label><input type={t} value={vals[k] ?? ''} onChange={e => setVals({ ...vals, [k]: e.target.value })} /></div>)}</div>
        <button className="btn primary mt" disabled={busy} onClick={() => preview()}><I.Eye size={14} />Check changes</button></> : <div className="note mt">Tick customers in the table first.</div>)}
      {mode === 'excel' && <div className="mt"><div className="row" style={{ gap: 6 }}><button className="btn" onClick={() => download(`/crm/customers-bulk/template${projectId ? `?project_id=${projectId}` : ''}`)}><I.FileSpreadsheet size={14} />1. Download template</button>
        <label className="btn primary"><I.Upload size={14} />2. Upload filled file<input type="file" hidden accept=".xlsx" onChange={e => { const f = e.target.files?.[0]; if (f) preview(f); }} /></label></div>
        <div className="small muted mt">Change only the cells you want. Nothing is saved until you check the list and confirm. Money, units and instalments are never changed.</div></div>}</>}
    {pv && !res && <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Row</th><th>Customer</th><th>Changes</th><th>Problems</th></tr></thead><tbody>
      {pv.rows.map((r: any) => <tr key={`${r.row}-${r.booking_id}`} style={{ background: r.errors.length ? 'rgba(220,38,38,.06)' : undefined }}><td>{r.row}</td><td><b>{r.buyer_name ?? '—'}</b><div className="small muted">{r.project ?? ''} {r.unit ?? ''}</div></td>
        <td className="small">{r.changes.map((c: any) => <div key={c.field}>{c.label}: <s className="muted">{c.old ?? '—'}</s> → <b>{c.new ?? '—'}</b></div>)}{!r.changes.length && !r.errors.length && <span className="muted">No change</span>}</td>
        <td className="small">{r.errors.map((e: string) => <div key={e} style={{ color: 'var(--c-danger)' }}>✗ {e}</div>)}{r.warnings.map((w: string) => <div key={w} style={{ color: 'var(--c-warning)' }}>⚠ {w}</div>)}</td></tr>)}</tbody></table></div>}
    {res && <div className="mt"><div className="note">Saved {res.saved} · not saved {res.invalid} · batch <b>{res.batch}</b></div>{res.errors.length > 0 && <button className="btn mt" onClick={() => errorCsv(res.errors)}><I.Download size={14} />Download error report</button>}</div>}
  </Modal>;
}

/** Checklist per project (and property type): required / optional / not applicable. */
function ChecklistConfig({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const L = useLoad<any>(`/crm/projects/${projectId}/possession-items`, [projectId]); const toast = useToast(); const [err, setErr] = useState<any>(null); const [n, setN] = useState<any>({ category: 'legal', title: '', property_type: '', requirement: 'optional' });
  const run = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); L.reload(); } catch (e) { setErr(e); } };
  const x = L.data;
  return <Modal size="xl" title="Possession checklist for this project" onClose={onClose}>
    <ErrorBox e={err || L.error} />
    <div className="small muted mb">Mark what is <b>required</b> for this project. Items can be only for one property type (Flat, Plot, Shop …). "Not applicable" hides the item. Every unit is not assumed to need every document.</div>
    {x && !x.items.length && <button className="btn primary" onClick={() => run(() => post(`/crm/projects/${projectId}/possession-items/defaults`), 'Standard list added – now mark what is required')}><I.ListPlus size={14} />Start with the standard list</button>}
    {x?.items.length > 0 && <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Item</th><th>Group</th><th>Property type</th><th>Needed</th><th>Buyer sees</th><th></th></tr></thead><tbody>
      {x.items.map((it: any) => <tr key={it.id}><td>{it.title}</td><td>{CAT[it.category]}</td>
        <td><select value={it.property_type ?? ''} onChange={e => run(() => put(`/crm/possession-items/${it.id}`, { property_type: e.target.value }), 'Saved ✓')}><option value="">All</option>{x.property_types.map((t: string) => <option key={t}>{t}</option>)}</select></td>
        <td><select value={it.requirement} onChange={e => run(() => put(`/crm/possession-items/${it.id}`, { requirement: e.target.value }), 'Saved ✓')}><option value="required">Required</option><option value="optional">Optional</option><option value="na">Not applicable</option></select></td>
        <td><input type="checkbox" checked={it.buyer_visible} onChange={e => run(() => put(`/crm/possession-items/${it.id}`, { buyer_visible: e.target.checked }), 'Saved ✓')} /></td>
        <td><button className="btn sm" onClick={() => { if (confirm('Remove this item?')) run(() => del(`/crm/possession-items/${it.id}`), 'Removed'); }}><I.Trash2 size={12} /></button></td></tr>)}</tbody></table></div>}
    {x && <div className="row mt" style={{ gap: 4, flexWrap: 'wrap' }}><select value={n.category} onChange={e => setN({ ...n, category: e.target.value })}>{Object.entries(CAT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <input placeholder="New item" value={n.title} onChange={e => setN({ ...n, title: e.target.value })} /><select value={n.property_type} onChange={e => setN({ ...n, property_type: e.target.value })}><option value="">All types</option>{x.property_types.map((t: string) => <option key={t}>{t}</option>)}</select>
      <select value={n.requirement} onChange={e => setN({ ...n, requirement: e.target.value })}><option value="required">Required</option><option value="optional">Optional</option></select>
      <button className="btn primary" disabled={!n.title.trim()} onClick={() => run(async () => { await post(`/crm/projects/${projectId}/possession-items`, { ...n, property_type: n.property_type || undefined }); setN({ ...n, title: '' }); }, 'Added')}><I.Plus size={14} />Add</button></div>}
  </Modal>;
}

function PossessionReport({ projectId, onOpen }: { projectId: string; onOpen: (id: number) => void }) {
  const R = useLoad<any>(`/crm/possession-report${projectId ? `?project_id=${projectId}` : ''}`, [projectId]); const [cfg, setCfg] = useState(false); const { can } = useApp();
  if (R.error) return <ErrorBox e={R.error} />; const x = R.data; if (!x) return null;
  return <>{(can('crm.inventory.manage', 'crm.leads.all')) && <div className="row mb">{projectId ? <button className="btn" onClick={() => setCfg(true)}><I.ListChecks size={14} />Checklist for this project</button> : <span className="small muted">Choose a project to set its checklist.</span>}</div>}
    <div className="grid g4 mb">{x.by_project.map((p: any) => <Stat key={p.id} icon={<I.KeyRound size={18} />} label={p.name} value={`${p.handed_over}/${p.bookings}`} sub={`${p.docs_pending} with documents pending · ${p.snags_open} open snags`} />)}</div>
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Unit</th><th>Buyer</th><th>Handover</th><th>Planned</th><th>Required pending</th><th>Open snags</th><th>Buyer confirmed</th></tr></thead><tbody>
      {x.rows.map((r: any) => <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => onOpen(r.id)}><td>{r.project} · {r.unit}</td><td>{r.buyer_name}</td><td><Badge c={HS[r.handover][0]}>{HS[r.handover][1]}</Badge></td><td>{r.planned_on ? fmtDate(r.planned_on) : '—'}</td>
        <td>{r.required_pending ? <b style={{ color: 'var(--c-warning)' }}>{r.required_pending}</b> : '0'}</td><td>{r.open_snags || '0'}</td><td>{r.customer_ack_at ? fmtDate(r.customer_ack_at) : '—'}</td></tr>)}</tbody></table></div>
    {cfg && <ChecklistConfig projectId={projectId} onClose={() => { setCfg(false); R.reload(); }} />}</>;
}

function DocApprovals({ onOpen }: { onOpen: (id: number) => void }) {
  const [st, setSt] = useState('pending'); const L = useLoad<any[]>(`/crm/generated-docs?status=${st}`, [st]);
  const TITLES: Record<string, string> = { ledger_statement: 'Payment ledger statement', outstanding_statement: 'Final outstanding statement', no_dues: 'No dues certificate', possession_letter: 'Possession letter', handover_record: 'Handover record' };
  return <><Tabs tabs={[['pending', 'Waiting approval'], ['issued', 'Issued'], ['rejected', 'Rejected']]} value={st} onChange={setSt} /><ErrorBox e={L.error} />
    <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Document</th><th>Buyer / unit</th><th>Asked by</th><th></th></tr></thead><tbody>
      {L.data?.map(g => <tr key={g.id}><td><b>{TITLES[g.kind] ?? g.kind}</b><div className="small muted">{g.doc_no ?? ''}{g.reject_reason ? ` · ${g.reject_reason}` : ''}</div></td><td><a onClick={() => onOpen(g.booking_id)} style={{ cursor: 'pointer' }}>{g.buyer_name}</a><div className="small muted">{g.project} · {g.unit}</div></td>
        <td className="small">{g.requested_by_email}<div className="muted">{fmtDT(g.requested_at)}</div></td><td>{g.status === 'pending' && <DecideButtons id={g.id} onDone={L.reload} />}</td></tr>)}
      {L.data && !L.data.length && <tr><td colSpan={4} className="muted">Nothing here.</td></tr>}</tbody></table></div></>;
}

/** /crm/bookings — the upgraded Bookings & buyers page. */
/** `picker` / `detail` / `projectId` come from the Bookings page (components/BookingDesk.tsx): the picker chooses the project, a chosen unit replaces the list. */
export function BookingsHub({ BookingModal, BookingImport, projectId, picker, detail, version, unitLabels, closed = [], onNew, onOpen }: { BookingModal: any; BookingImport: any; projectId: string; picker?: ReactNode; detail?: ReactNode; version?: number; unitLabels?: Set<string>; closed?: any[]; onNew?: () => void; onOpen?: (id: number) => void }) {
  const { can } = useApp(); const pid = projectId; const [oid, setOid] = useState(''); const [tab, setTab] = useState('bookings'); const [id, setId] = useState<number | null>(null);
  const D = useLoad<any>(`/crm/bookings-dashboard?${new URLSearchParams({ ...(pid ? { project_id: pid } : {}), ...(oid ? { owner_user_id: oid } : {}) })}`, [pid, oid, version]);
  useEffect(() => { setSel(new Set()); setTab('bookings'); }, [pid]);
  const [sel, setSel] = useState<Set<number>>(new Set()); const [bulk, setBulk] = useState(false); const [deals, setDeals] = useState(false); const [imp, setImp] = useState(false); const [q, setQ] = useState(''); const [due, setDue] = useState(false);
  const x = D.data; const t = x?.totals;
  const rows = useMemo(() => (x?.rows ?? []).filter((r: any) => (!unitLabels || unitLabels.has(r.unit)) && (!due || r.due_now > 0) && (!q || `${r.buyer_name} ${r.phone} ${r.unit} ${r.project}`.toLowerCase().includes(q.toLowerCase()))), [x, q, due, unitLabels]);
  const allSel = rows.length > 0 && rows.every((r: any) => sel.has(r.id));
  const groupTable = (g: any[], label: string) => <div className="tbl-wrap"><table className="tbl"><thead><tr><th>{label}</th><th className="num">Bookings</th><th className="num">Sale value</th><th className="num">Received</th><th className="num">Outstanding</th><th className="num">Due now</th><th className="num">Collected</th></tr></thead><tbody>
    {g.map(r => <tr key={r.id}><td><b>{r.name}</b></td><td className="num">{r.bookings}</td><td className="num">{cr(r.sale_value)}</td><td className="num">{cr(r.received)}</td><td className="num">{cr(r.outstanding)}</td><td className="num">{r.due_now ? <b style={{ color: 'var(--c-warning)' }}>{cr(r.due_now)}</b> : '—'}</td><td className="num">{r.collected_pct}%</td></tr>)}</tbody></table></div>;
  return <>
    <PageHead title="Bookings" sub="Choose a project, then its building and unit. Everything about it opens below.">
      <details className="bd-more"><summary className="btn"><I.Ellipsis size={16} />More</summary><div>
        {can('crm.bookings') && <button onClick={() => setImp(true)}><I.FileSpreadsheet size={15} />Import bookings</button>}
        <button onClick={() => setBulk(true)}><I.Users size={15} />Update customers{sel.size ? ` (${sel.size})` : ''}</button>
        {can('crm.bookings', 'crm.receipts') && <button onClick={() => setDeals(true)}><I.FileSpreadsheet size={15} />Bulk edit – deals & payments{sel.size ? ` (${sel.size})` : ''}</button>}</div></details>
      {onNew && <button className="btn primary" onClick={onNew}><I.Plus size={15} />New booking</button>}</PageHead>
    <ErrorBox e={D.error} />
    {picker}
    {detail}
    {!detail && <>
    {t && !unitLabels && <div className="grid g4 mb">
      <Stat icon={<I.BadgeCheck size={18} />} label="Active bookings" value={t.active} sub={t.loans_pending ? `${t.loans_pending} loans in process` : undefined} />
      <Stat icon={<I.IndianRupee size={18} />} label="Total sale value" value={cr(t.sale_value)} color="#E4773C" />
      <Stat icon={<I.Wallet size={18} />} label="Received" value={cr(t.received)} sub={t.sale_value ? `${Math.round(100 * t.received / t.sale_value)}% collected` : undefined} color="var(--c-success)" />
      <Stat icon={<I.Hourglass size={18} />} label="Outstanding" value={cr(t.outstanding)} sub={t.due_now ? `${cr(t.due_now)} due now · ${t.overdue_count} late` : 'nothing due now'} color="var(--c-warning)" onClick={() => { setTab('bookings'); setDue(true); }} />
    </div>}
    <Tabs tabs={[['bookings', 'Bookings'], ...(closed.length ? [['closed', `Cancelled (${closed.length})`] as [string, string]] : []), ...(pid ? [] : [['project', 'By project'] as [string, string]]), ['people', 'By sales person'], ['possession', 'Possession'], ...(can('crm.docs.approve', 'crm.leads.all', 'crm.receipts') ? [['docs', 'Document approvals'] as [string, string]] : [])]} value={tab} onChange={setTab} />
    <div className="card mt"><div className="card-b">
      {tab === 'bookings' && <><div className="row mb" style={{ gap: 6, flexWrap: 'wrap' }}><input placeholder="Search buyer, mobile, unit" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 280 }} />{x?.people.length > 0 && <select value={oid} onChange={e => setOid(e.target.value)} style={{ width: 'auto' }}><option value="">All sales people</option>{x.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}<label className="row" style={{ gap: 6 }}><input type="checkbox" checked={due} onChange={e => setDue(e.target.checked)} />Only with dues now</label>
        <span className="right small muted">{sel.size ? `${sel.size} selected` : 'Tick rows to update many bookings together'}</span></div>
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th><input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(rows.map((r: any) => r.id)))} /></th><th>Buyer</th><th>Unit</th><th className="num">Sale value</th><th>Payment received</th><th className="num">Outstanding</th><th>Due</th><th>Loan</th><th>Handover</th><th>Sales person</th></tr></thead><tbody>
          {rows.map((r: any) => <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setId(r.id)}><td onClick={e => e.stopPropagation()}><input type="checkbox" checked={sel.has(r.id)} onChange={() => { const s = new Set(sel); s.has(r.id) ? s.delete(r.id) : s.add(r.id); setSel(s); }} /></td>
            <td><div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><div><b>{r.buyer_name}</b><div className="small muted">{r.phone}</div></div><CallBtns phone={r.phone} /></div></td><td><b style={{ whiteSpace: 'nowrap' }}>{r.unit}</b><div className="small muted">{r.project}</div></td><td className="num">{cr(r.net)}</td><td style={{ minWidth: 150 }}>{r.received == null ? '—' : <><Pbar r={r} /><div className="small" style={{ marginTop: 4 }}><b>{cr(r.received)}</b> <span className="muted">{r.net ? Math.round(100 * r.received / r.net) : 0}% received</span></div></>}</td><td className="num"><b style={{ color: r.outstanding > 0 ? 'var(--c-warning)' : 'var(--c-success)' }}>{cr(r.outstanding)}</b></td>
            <td>{r.overdue > 0 ? <Badge c="b-red">{`${cr(r.overdue)} late`}</Badge> : r.due_now > 0 ? <Badge c="b-amber">{`${cr(r.due_now)} due`}</Badge> : r.next_due ? <span className="small muted">next {fmtDate(r.next_due)}</span> : <span className="small muted">—</span>}</td>
            <td className="small">{r.loan_bank ? `${r.loan_bank} · ${String(r.loan_status ?? '').replace('_', ' ')}` : '—'}</td><td><Badge c={HS[r.handover][0]}>{HS[r.handover][1]}</Badge></td><td className="small">{r.owner_name ?? '—'}</td></tr>)}
          {x && !rows.length && <tr><td colSpan={10} className="muted">No bookings.</td></tr>}</tbody></table></div></>}
      {tab === 'closed' && closed.map(b => <button key={b.id} type="button" className="bd-old" onClick={() => onOpen?.(b.id)}><span><b>{b.buyer_name}</b><small>{b.unit} · {fmtDate(b.booked_on)} · {b.phone}</small></span><Badge c="b-red">{b.status}</Badge><I.ChevronRight size={16} /></button>)}
      {tab === 'project' && x && groupTable(x.by_project, 'Project')}
      {tab === 'people' && x && groupTable(x.by_salesperson, 'Sales person')}
      {tab === 'possession' && <PossessionReport projectId={pid} onOpen={setId} />}
      {tab === 'docs' && <DocApprovals onOpen={setId} />}
    </div></div></>}
    {imp && <BookingImport onClose={() => setImp(false)} onDone={() => { setImp(false); D.reload(); }} />}
    {bulk && <BulkUpdate projectId={pid} selected={(x?.rows ?? []).filter((r: any) => sel.has(r.id))} onClose={() => setBulk(false)} onDone={() => { D.reload(); setSel(new Set()); }} />}
    {deals && <BulkDeals projectId={pid} selected={(x?.rows ?? []).filter((r: any) => sel.has(r.id))} onClose={() => setDeals(false)} onDone={() => { D.reload(); setSel(new Set()); }} />}
    {id && <BookingModal id={id} onClose={() => setId(null)} onChanged={D.reload} />}
  </>;
}

/** Buyer side (customer portal): possession checklist, handover confirmation, report a problem. */
export function BuyerPossession({ bookingId }: { bookingId: number }) {
  const P = useLoad<any>(`/customer/bookings/${bookingId}/possession`, [bookingId]); const toast = useToast(); const [err, setErr] = useState<any>(null); const [sn, setSn] = useState<any>(null);
  const x = P.data; if (P.error) return <ErrorBox e={P.error} />; if (!x) return null; const h = x.handover;
  return <div className="grid g2">
    <div className="card"><div className="card-h"><h3>Possession checklist</h3></div><div className="card-b">
      {(['legal', 'accounts', 'handover'] as const).map(c => { const its = x.items.filter((i: any) => i.category === c); if (!its.length) return null;
        return <div key={c} className="mb"><b className="small">{CAT[c]}</b>{its.map((it: any) => <div key={it.id} className="kv"><span>{it.status === 'done' ? '✅' : it.status === 'na' ? '➖' : '⏳'} {it.title}</span>{it.file_id ? <a className="btn sm" href={fileUrl(it.file_id)} target="_blank" rel="noreferrer">Open</a> : <span className="small muted">{it.status === 'done' ? 'Done' : 'Pending'}</span>}</div>)}</div>; })}
      {!x.items.length && <div className="muted">The checklist will appear here near possession.</div>}</div></div>
    <div className="card"><div className="card-h"><h3>Handover</h3><Badge c={HS[h.status][0]}>{HS[h.status][1]}</Badge></div><div className="card-b">
      <ErrorBox e={err} />
      {h.planned_on && <div className="kv"><span>Planned on</span><b>{fmtDate(h.planned_on)}</b></div>}
      {(h.keys ?? []).map((k: any, i: number) => <div key={i} className="kv"><span>🔑 {k.label}</span><b>{k.count}</b></div>)}
      {(h.meters ?? []).map((m: any, i: number) => <div key={i} className="kv"><span>⚡ {m.kind} {m.number}</span><b>{m.reading}</b></div>)}
      {['ready', 'handed_over'].includes(h.status) && (h.customer_ack_at ? <div className="note mt">You confirmed the handover on {fmtDT(h.customer_ack_at)}. Thank you!</div>
        : <button className="btn primary mt" onClick={async () => { if (!confirm('Confirm that you received the keys and the unit?')) return; try { await post(`/customer/bookings/${bookingId}/handover-ack`); toast('Thank you – confirmed'); P.reload(); } catch (e) { setErr(e); } }}><I.Check size={14} />I received the keys</button>)}
      <h4 className="mt">Problems in the unit</h4>
      {x.snags.map((g: any) => <div key={g.id} className="kv"><span>{g.title}{g.location ? ` · ${g.location}` : ''}</span><Badge c={g.status === 'open' ? 'b-amber' : 'b-green'}>{g.status === 'open' ? 'Open' : 'Fixed'}</Badge></div>)}
      {!x.snags.length && <div className="small muted">None reported.</div>}
      {sn ? <div className="row mt" style={{ gap: 4, flexWrap: 'wrap' }}><input placeholder="What is wrong?" value={sn.title} onChange={e => setSn({ ...sn, title: e.target.value })} /><input placeholder="Where (room)" value={sn.location} onChange={e => setSn({ ...sn, location: e.target.value })} />
        <button className="btn sm primary" disabled={!sn.title} onClick={async () => { try { await post(`/customer/bookings/${bookingId}/snags`, { title: sn.title, location: sn.location || undefined }); toast('Sent to the site team'); setSn(null); P.reload(); } catch (e) { setErr(e); } }}>Send</button></div>
        : <button className="btn sm mt" onClick={() => setSn({ title: '', location: '' })}><I.Wrench size={12} />Report a problem</button>}
    </div></div>
  </div>;
}
