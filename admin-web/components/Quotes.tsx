'use client';
/** Old ideas batch C: unit quotation PDF + WhatsApp share (#12), demand letter share, shift roster (#14). */
import { useMemo, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Tabs, useLoad, useToast } from '@/components/ui';
import { apiBase, download, fmtDate, get, inr, post, put, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const wa = (p: string | null | undefined, t: string) => { const ph = String(p ?? '').replace(/\D/g, '').slice(-10); return `https://wa.me/${ph.length === 10 ? '91' + ph : ''}?text=${encodeURIComponent(t)}`; };
const absolute = (path: string) => { const b = apiBase(); return b.startsWith('http') ? b.replace(/\/api$/, '') + path : (typeof window !== 'undefined' ? location.origin : '') + path; };

/** Share a quotation / demand: makes a time-limited link and opens WhatsApp with it. */
export async function shareOnWhatsApp(url: string, toast: (m: string) => void) {
  try { const r = await post(url); window.open(wa(r.phone, `${r.text}\n${absolute(r.path)}`), '_blank'); } catch (e: any) { toast(e.message); }
}

export function QuotationModal({ lead, onClose, onDone }: { lead?: any; onClose: () => void; onDone?: () => void }) {
  const { can } = useApp(); const toast = useToast();
  const projects = useLoad<any[]>('/crm/projects'); const [pid, setPid] = useState<string>(lead?.project_id ? String(lead.project_id) : '');
  const units = useLoad<any[]>(pid ? `/crm/projects/${pid}/units` : null, [pid]); const charges = useLoad<any>(pid ? `/crm/projects/${pid}/charges` : null, [pid]);
  const [f, setF] = useState<any>({ customer_name: lead?.name ?? '', phone: lead?.phone ?? '', valid_days: 15, discount: '', optional_ids: [] as number[] });
  const [done, setDone] = useState<any>(null);
  const avail = (units.data ?? []).filter((u: any) => ['available', 'hold'].includes(u.status));
  const optional = (charges.data?.charges ?? []).filter((c: any) => c.optional && c.is_active);
  const save = async () => { try { const r = await post('/crm/quotations', { unit_id: Number(f.unit_id), lead_id: lead?.id, customer_name: f.customer_name, phone: f.phone || undefined, discount: f.discount ? Number(f.discount) : undefined, optional_ids: f.optional_ids, valid_days: Number(f.valid_days), note: f.note || undefined });
    setDone(r); onDone?.(); toast(`Quotation ${r.quote_no} ready`); } catch (e: any) { toast(e.message); } };
  if (done) return <Modal title={`Quotation ${done.quote_no}`} onClose={onClose} footer={<>
    <button className="btn" onClick={() => download(`/crm/quotations/${done.id}.pdf`, `${done.quote_no}.pdf`)}><I.Download size={14} />PDF</button>
    <button className="btn primary" style={{ background: '#25D366', borderColor: '#25D366' }} onClick={() => shareOnWhatsApp(`/crm/quotations/${done.id}/share`, toast)}><WaIcon size={14} />Send on WhatsApp</button></>}>
    <div className="kv"><span>Total cost</span><b>{inr(done.total)}</b></div><div className="kv"><span>Valid till</span><b>{fmtDate(done.valid_until)}</b></div>
    <div className="small muted mt">The WhatsApp link opens the PDF without login and stops working after the validity date.</div></Modal>;
  return <Modal title="New quotation" onClose={onClose} footer={<button className="btn primary" disabled={!f.unit_id || !f.customer_name} onClick={save}><I.FileText size={14} />Make quotation</button>}>
    <div className="grid g2">
      <div><label>Customer name</label><input value={f.customer_name} onChange={e => setF({ ...f, customer_name: e.target.value })} /></div>
      <div><label>Mobile</label><input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></div>
      <div><label>Project</label><select value={pid} onChange={e => { setPid(e.target.value); setF({ ...f, unit_id: '', optional_ids: [] }); }}><option value="">Choose…</option>{(projects.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div><label>Unit (available)</label><select value={f.unit_id ?? ''} onChange={e => setF({ ...f, unit_id: e.target.value })} disabled={!pid}><option value="">Choose…</option>{avail.map((u: any) => <option key={u.id} value={u.id}>{`${u.label}${u.config ? ' · ' + u.config : ''}${u.rate ? ' · ' + inr(u.rate) : ''}`}</option>)}</select></div>
      {(can('crm.price.approve') || can('crm.leads.all')) && <div><label>Discount (₹)</label><input type="number" value={f.discount} onChange={e => setF({ ...f, discount: e.target.value })} /></div>}
      <div><label>Valid for (days)</label><input type="number" min={1} max={60} value={f.valid_days} onChange={e => setF({ ...f, valid_days: e.target.value })} /></div>
    </div>
    {optional.length > 0 && <div className="mt"><label>Optional charges to include</label>{optional.map((c: any) => <label key={c.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.optional_ids.includes(c.id)} onChange={e => setF({ ...f, optional_ids: e.target.checked ? [...f.optional_ids, c.id] : f.optional_ids.filter((x: number) => x !== c.id) })} />{c.name}</label>)}</div>}
    <label className="mt">Note on the quotation</label><input value={f.note ?? ''} onChange={e => setF({ ...f, note: e.target.value })} />
    <div className="small muted mt">Price and project charges come from the inventory and the charge list. Only a sales manager can give a discount.</div>
  </Modal>;
}

export function QuotationsPage() {
  const toast = useToast(); const l = useLoad<any[]>('/crm/quotations'); const [neu, setNeu] = useState(false);
  return <>
    <PageHead title="Quotations" sub="Quotation PDF for a unit before booking – price, discount and every project charge, with a validity date. Send it on WhatsApp in one tap."><button className="btn primary" onClick={() => setNeu(true)}><I.Plus size={14} />New quotation</button></PageHead>
    <ErrorBox e={l.error} />
    <div className="card"><div className="card-b"><div className="tbl-wrap"><table className="tbl"><thead><tr><th>No.</th><th>Customer</th><th>Unit</th><th>Total</th><th>Valid till</th><th>By</th><th /></tr></thead><tbody>
      {(l.data ?? []).map(q => { const expired = String(q.valid_until).slice(0, 10) < today(); return <tr key={q.id}><td><b>{q.quote_no}</b><div className="small muted">{fmtDate(q.created_at)}</div></td><td>{q.customer_name}<div className="small muted">{q.phone ?? ''}</div></td>
        <td>{`${q.project} · ${q.unit}`}</td><td><b>{inr(q.total)}</b>{q.discount > 0 && <div className="small muted">{`discount ${inr(q.discount)}`}</div>}</td><td>{expired ? <Badge c="b-gray">{`Expired ${fmtDate(q.valid_until)}`}</Badge> : fmtDate(q.valid_until)}</td><td className="small">{q.created_by_email}</td>
        <td style={{ whiteSpace: 'nowrap' }}><button className="btn sm" onClick={() => download(`/crm/quotations/${q.id}.pdf`, `${q.quote_no}.pdf`)}><I.Download size={13} /></button>{!expired && <button className="btn sm" style={{ background: '#25D366', color: '#fff', borderColor: '#25D366' }} onClick={() => shareOnWhatsApp(`/crm/quotations/${q.id}/share`, toast)}><WaIcon size={13} /></button>}</td></tr>; })}
      {l.data && !l.data.length && <tr><td colSpan={7} className="muted">No quotations yet.</td></tr>}
    </tbody></table></div></div></div>
    {neu && <QuotationModal onClose={() => setNeu(false)} onDone={l.reload} />}
  </>;
}

// ---------------------------------------------------------------- #14 roster
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const monday = (d: string) => { const t = new Date(d + 'T00:00:00Z'); return addDays(d, -((t.getUTCDay() + 6) % 7)); };

export function RosterPage() {
  const toast = useToast(); const [from, setFrom] = useState(monday(today())); const to = addDays(from, 6);
  const l = useLoad<any>(`/roster?from=${from}&to=${to}`, [from]); const d = l.data;
  const [cell, setCell] = useState<any>(null); const [bulk, setBulk] = useState<any>(null);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(from, i)), [from]);
  const map = useMemo(() => { const m = new Map<string, any>(); for (const e of d?.entries ?? []) m.set(`${e.employee_id}|${String(e.work_date).slice(0, 10)}`, e); return m; }, [d]);
  const save = async (entries: any[]) => { try { const r = await put('/roster', { entries }); toast(`${r.saved} saved`); setCell(null); l.reload(); } catch (e: any) { toast(e.message); } };
  const copyPrev = async () => {
    try { const prev = await get(`/roster?from=${addDays(from, -7)}&to=${addDays(from, -1)}`);
      const entries = prev.entries.map((e: any) => ({ employee_id: e.employee_id, work_date: addDays(String(e.work_date).slice(0, 10), 7), shift_id: e.shift_id ?? undefined, site_id: e.site_id ?? undefined, is_off: e.is_off, note: e.note ?? undefined }));
      if (!entries.length) { toast('Last week has no roster changes to copy'); return; } await save(entries); } catch (e: any) { toast(e.message); }
  };
  const show = (e: any, day: string) => { const r = map.get(`${e.id}|${day}`); const off = r ? r.is_off : (e.weekly_off_days ?? []).includes(new Date(day + 'T00:00:00Z').getUTCDay());
    if (off) return <span className={r ? 'badge b-red' : 'muted'}>Off</span>;
    return <span className={r ? 'badge b-blue' : 'small'}>{r?.shift ?? e.shift ?? '—'}{(r?.site ?? null) && <div className="small">{r.site}</div>}</span>; };
  return <>
    <PageHead title="Shift roster" sub="Who works which shift, at which site, and who is off – day by day. A changed day overrides the normal shift and weekly off for attendance and salary.">
      <button className="btn" onClick={copyPrev}><I.Copy size={14} />Copy last week</button><button className="btn primary" onClick={() => setBulk({ employee_ids: [], from, to, weekdays: [] })}><I.CalendarRange size={14} />Assign many</button></PageHead>
    <ErrorBox e={l.error} />
    <div className="row mb" style={{ gap: 8 }}><button className="btn sm" onClick={() => setFrom(addDays(from, -7))}><I.ChevronLeft size={14} /></button><b>{`${fmtDate(from)} – ${fmtDate(to)}`}</b><button className="btn sm" onClick={() => setFrom(addDays(from, 7))}><I.ChevronRight size={14} /></button><button className="btn sm" onClick={() => setFrom(monday(today()))}>This week</button></div>
    <div className="card"><div className="card-b"><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th>{days.map(x => <th key={x} style={{ textAlign: 'center' }}>{`${DAY[new Date(x + 'T00:00:00Z').getUTCDay()]} ${x.slice(8)}`}</th>)}</tr></thead><tbody>
      {(d?.employees ?? []).map((e: any) => <tr key={e.id}><td><b>{e.name}</b><div className="small muted">{`${e.department ?? ''} · ${e.shift ?? 'no shift'}`}</div></td>
        {days.map(x => <td key={x} style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => { const r = map.get(`${e.id}|${x}`); setCell({ e, day: x, shift_id: r?.shift_id ?? '', site_id: r?.site_id ?? '', is_off: r?.is_off ?? false, note: r?.note ?? '', exists: !!r }); }}>{show(e, x)}</td>)}</tr>)}
      {d && !d.employees.length && <tr><td colSpan={8} className="muted">No team members.</td></tr>}
    </tbody></table></div></div></div>
    {cell && <Modal title={`${cell.e.name} · ${fmtDate(cell.day)}`} onClose={() => setCell(null)} footer={<>
      {cell.exists && <button className="btn" onClick={() => save([{ employee_id: cell.e.id, work_date: cell.day, clear: true }])}>Back to normal</button>}
      <button className="btn primary" onClick={() => save([{ employee_id: cell.e.id, work_date: cell.day, is_off: cell.is_off, shift_id: cell.shift_id ? Number(cell.shift_id) : undefined, site_id: cell.site_id ? Number(cell.site_id) : undefined, note: cell.note || undefined }])}>Save</button></>}>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={cell.is_off} onChange={e => setCell({ ...cell, is_off: e.target.checked })} />Off this day</label>
      {!cell.is_off && <div className="grid g2 mt"><div><label>Shift</label><select value={cell.shift_id} onChange={e => setCell({ ...cell, shift_id: e.target.value })}><option value="">Normal ({cell.e.shift ?? '—'})</option>{d.shifts.map((s: any) => <option key={s.id} value={s.id}>{`${s.name} (${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)})`}</option>)}</select></div>
        <div><label>Site</label><select value={cell.site_id} onChange={e => setCell({ ...cell, site_id: e.target.value })}><option value="">Normal ({cell.e.site ?? '—'})</option>{d.sites.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div></div>}
      <label className="mt">Note</label><input value={cell.note} onChange={e => setCell({ ...cell, note: e.target.value })} />
    </Modal>}
    {bulk && d && <Modal size="lg" title="Assign many" onClose={() => setBulk(null)} footer={<button className="btn primary" disabled={!bulk.employee_ids.length} onClick={async () => { try { const r = await post('/roster/bulk', { ...bulk, shift_id: bulk.shift_id ? Number(bulk.shift_id) : undefined, site_id: bulk.site_id ? Number(bulk.site_id) : undefined, weekdays: bulk.weekdays.length ? bulk.weekdays : undefined }); toast(`${r.saved} saved`); setBulk(null); l.reload(); } catch (e: any) { toast(e.message); } }}>Save</button>}>
      <div className="grid g2"><div><label>From</label><input type="date" value={bulk.from} onChange={e => setBulk({ ...bulk, from: e.target.value })} /></div><div><label>To</label><input type="date" value={bulk.to} onChange={e => setBulk({ ...bulk, to: e.target.value })} /></div></div>
      <label className="mt">Only these days (none = every day)</label><div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{DAY.map((n, i) => <label key={n} className="row" style={{ gap: 4 }}><input type="checkbox" checked={bulk.weekdays.includes(i)} onChange={e => setBulk({ ...bulk, weekdays: e.target.checked ? [...bulk.weekdays, i] : bulk.weekdays.filter((x: number) => x !== i) })} />{n}</label>)}</div>
      <label className="row mt" style={{ gap: 6 }}><input type="checkbox" checked={!!bulk.is_off} onChange={e => setBulk({ ...bulk, is_off: e.target.checked })} />Off</label>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!bulk.clear} onChange={e => setBulk({ ...bulk, clear: e.target.checked })} />Back to normal (remove changes)</label>
      {!bulk.is_off && !bulk.clear && <div className="grid g2 mt"><div><label>Shift</label><select value={bulk.shift_id ?? ''} onChange={e => setBulk({ ...bulk, shift_id: e.target.value })}><option value="">Normal</option>{d.shifts.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div><label>Site</label><select value={bulk.site_id ?? ''} onChange={e => setBulk({ ...bulk, site_id: e.target.value })}><option value="">Normal</option>{d.sites.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div></div>}
      <label className="mt">People</label><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={bulk.employee_ids.length === d.employees.length} onChange={e => setBulk({ ...bulk, employee_ids: e.target.checked ? d.employees.map((x: any) => x.id) : [] })} />Everyone</label>
      <div style={{ maxHeight: 240, overflow: 'auto' }}>{d.employees.map((x: any) => <label key={x.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={bulk.employee_ids.includes(x.id)} onChange={e => setBulk({ ...bulk, employee_ids: e.target.checked ? [...bulk.employee_ids, x.id] : bulk.employee_ids.filter((y: number) => y !== x.id) })} />{`${x.name} · ${x.department ?? ''}`}</label>)}</div>
    </Modal>}
  </>;
}
