'use client';
/** Issue #35 — daily work checklists: today board (team / company), review, templates editor, report. */
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { get, post, put, fmtDate, fileUrl, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const ST: Record<string, [string, string]> = { open: ['b-amber', 'Not submitted'], submitted: ['b-blue', 'Waiting review'], approved: ['b-green', 'Done'], returned: ['b-red', 'Returned'] };
const IST: Record<string, [string, string]> = { not_started: ['b-gray', '—'], done: ['b-green', 'Done'], pending: ['b-amber', 'Pending'], issue: ['b-red', 'Issue'], na: ['b-gray', 'N/A'] };
const LINKS: [string, string][] = [['none', 'Nothing'], ['vehicle_km_start', 'Vehicle: km at start'], ['vehicle_km_end', 'Vehicle: km at end'], ['vehicle_fuel_litres', 'Vehicle: fuel litres'], ['vehicle_fuel_amount', 'Vehicle: fuel ₹'], ['stock_use', 'Stock used (material)']];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function RunModal({ id, onClose, onDone }: { id: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const { me } = useApp(); const r = useLoad<any>(`/checklists/runs/${id}`, [id]); const [c, setC] = useState(''); const [err, setErr] = useState<any>(null);
  const decide = async (decision: string) => { setErr(null); try { await post(`/checklists/runs/${id}/review`, { decision, comment: c || undefined }); toast(decision === 'approve' ? 'Approved ✓' : 'Returned'); onDone(); onClose(); } catch (e) { setErr(e); } };
  const x = r.data; const own = x && me?.employee?.id === x.employee_id;
  return <Modal title={x ? `${x.name} · ${x.employee}` : 'Checklist'} onClose={onClose} size="lg"
    footer={x?.status === 'submitted' && !own ? <><input style={{ flex: 1 }} placeholder="Comment (needed to return)" value={c} onChange={e => setC(e.target.value)} /><button className="btn" onClick={() => decide('return')}><I.Undo2 size={14} />Return</button><button className="btn primary" onClick={() => decide('approve')}><I.Check size={14} />Approve</button></> : undefined}>
    <ErrorBox e={err} />
    {x && <><div className="small muted mb">{fmtDate(x.run_date)} · due {String(x.due_time).slice(0, 5)} · {x.department ?? ''} {x.designation ? `· ${x.designation}` : ''} · <Badge c={ST[x.status][0]}>{ST[x.status][1]}</Badge>{x.review_comment ? ` · “${x.review_comment}”` : ''}</div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>#</th><th>Item</th><th>Status</th><th>Reading / note</th><th>Photo</th></tr></thead><tbody>
        {x.items.map((i: any, n: number) => <tr key={i.id}><td>{n + 1}</td><td><b>{i.title}</b>{i.instructions && <div className="small muted">{i.instructions}</div>}</td>
          <td><Badge c={IST[i.status][0]}>{IST[i.status][1]}</Badge></td>
          <td className="small">{i.value_num != null ? `${Number(i.value_num)} ${i.unit ?? ''}` : ''}{i.value_text ? ` ${i.value_text}` : ''}{i.remark ? <div className="muted">{i.remark}</div> : null}{i.posted_ref ? <div className="muted">→ {i.posted_ref.replace(':', ' ')}</div> : null}</td>
          <td>{i.file_id ? <a className="btn sm" href={fileUrl(i.file_id)} target="_blank" rel="noreferrer"><I.Image size={12} /></a> : ''}</td></tr>)}
      </tbody></table></div></>}
  </Modal>;
}

function Board() {
  const [date, setDate] = useState(today()); const b = useLoad<any>(`/checklists/board?date=${date}`, [date]); const [open, setOpen] = useState<number | null>(null); const [f, setF] = useState('all');
  if (b.error) return <ErrorBox e={b.error} />;
  const runs = (b.data?.runs ?? []).filter((r: any) => f === 'all' || (f === 'waiting' ? r.status === 'submitted' : f === 'open' ? ['open', 'returned'].includes(r.status) : r.issues > 0));
  return <>
    <div className="row mb"><input type="date" value={date} onChange={e => setDate(e.target.value)} /><span className="small muted">{b.data?.company_view ? 'Whole company' : 'Your team'}</span></div>
    {b.data && <div className="grid g4 mb">
      <Stat icon={<I.ListChecks size={20} />} label="Done" value={`${b.data.totals.done}/${b.data.totals.total}`} color="var(--c-success)" onClick={() => setF('all')} />
      <Stat icon={<I.Inbox size={20} />} label="Waiting your review" value={b.data.totals.waiting} color="var(--c-primary)" onClick={() => setF('waiting')} />
      <Stat icon={<I.AlertTriangle size={20} />} label="Issues" value={b.data.totals.issues} color="var(--c-danger)" onClick={() => setF('issues')} />
      <Stat icon={<I.Clock size={20} />} label="Late / not submitted" value={b.data.totals.late} color="var(--c-warning)" onClick={() => setF('open')} />
    </div>}
    {!!b.data?.departments.length && <div className="card mb"><div className="card-b"><b>Departments</b><div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Department</th><th>Done</th><th>Not submitted</th><th>Issues</th><th>Waiting review</th></tr></thead><tbody>
      {b.data.departments.map((d: any) => <tr key={d.department}><td><b>{d.department}</b></td><td><Badge c={d.percent >= 90 ? 'b-green' : d.percent >= 60 ? 'b-amber' : 'b-red'}>{d.percent}%</Badge> {d.done}/{d.total}</td><td>{d.open}</td><td>{d.issues}</td><td>{d.waiting}</td></tr>)}</tbody></table></div></div></div>}
    <div className="card"><div className="card-b"><div className="row"><b>Checklists</b><span className="right" /><Tabs tabs={[['all', 'All'], ['waiting', 'Waiting review'], ['issues', 'Issues'], ['open', 'Not submitted']]} value={f} onChange={setF} /></div>
      <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Employee</th><th>Checklist</th><th>Progress</th><th>Status</th><th>Issues</th></tr></thead><tbody>
        {runs.map((r: any) => <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(r.id)}><td><b>{r.employee}</b><div className="small muted">{r.employee_code} · {r.department ?? ''}{r.designation ? ` · ${r.designation}` : ''}</div></td>
          <td>{r.name}<div className="small muted">due {String(r.due_time).slice(0, 5)}</div></td><td>{r.answered}/{r.total}</td><td><Badge c={ST[r.status][0]}>{ST[r.status][1]}</Badge></td><td>{r.issues ? <Badge c="b-red">{r.issues}</Badge> : ''}</td></tr>)}
        {b.data && !runs.length && <tr><td colSpan={5} className="muted">Nothing here.</td></tr>}
      </tbody></table></div></div></div>
    {open && <RunModal id={open} onClose={() => setOpen(null)} onDone={b.reload} />}
  </>;
}

function TemplateEditor({ t, onClose, onSaved }: { t: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const masters = useLoad<any>('/checklists/masters');
  const [v, setV] = useState<any>(() => t?.id ? { ...t, due_time: String(t.due_time).slice(0, 5), items: t.items.map((i: any) => ({ ...i })) } : { name: '', frequency: 'daily', weekdays: [], due_time: '18:00', review_required: false, skip_off_days: true, is_active: true, items: [{ title: '', kind: 'check', required: true, evidence: 'none', link: 'none' }] });
  const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const set = (k: string, x: any) => setV((o: any) => ({ ...o, [k]: x })); const setI = (n: number, k: string, x: any) => setV((o: any) => ({ ...o, items: o.items.map((i: any, j: number) => j === n ? { ...i, [k]: x } : i) }));
  const move = (n: number, d: number) => setV((o: any) => { const a = [...o.items]; const m = n + d; if (m < 0 || m >= a.length) return o; [a[n], a[m]] = [a[m], a[n]]; return { ...o, items: a }; });
  const save = async () => {
    setErr(null); setBusy(true);
    const body = { name: v.name, description: v.description || null, department_id: v.department_id ? Number(v.department_id) : null, designation_id: v.designation_id ? Number(v.designation_id) : null, frequency: v.frequency, weekdays: v.weekdays, month_day: v.frequency === 'monthly' ? Number(v.month_day || 1) : null,
      due_time: v.due_time, review_required: !!v.review_required, skip_off_days: !!v.skip_off_days, is_active: !!v.is_active,
      items: v.items.filter((i: any) => String(i.title ?? '').trim()).map((i: any) => ({ title: i.title, instructions: i.instructions || undefined, kind: i.kind, unit: i.unit || undefined, min_value: i.min_value === '' || i.min_value == null ? undefined : Number(i.min_value), max_value: i.max_value === '' || i.max_value == null ? undefined : Number(i.max_value), required: !!i.required, evidence: i.evidence, link: i.link, material_id: i.material_id ? Number(i.material_id) : undefined })) };
    try { if (t?.id) await put(`/checklists/templates/${t.id}`, body); else await post('/checklists/templates', body); toast('Saved ✓'); onSaved(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const m = masters.data ?? { departments: [], designations: [], materials: [] };
  return <Modal title={t?.id ? `Edit: ${t.name}` : 'New checklist'} onClose={onClose} size="xl" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
    <ErrorBox e={err} />
    {t?.id && <div className="note mb">Saving makes version {t.version + 1}. Checklists already given out keep their old items.</div>}
    <div className="form">
      <label>Name *<input value={v.name} onChange={e => set('name', e.target.value)} placeholder="Driver – daily vehicle check" /></label>
      <label>Designation (everyone with it gets this)<select value={v.designation_id ?? ''} onChange={e => set('designation_id', e.target.value || null)}><option value="">— any —</option>{m.designations.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Department<select value={v.department_id ?? ''} onChange={e => set('department_id', e.target.value || null)}><option value="">— any —</option>{m.departments.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>How often<select value={v.frequency} onChange={e => set('frequency', e.target.value)}><option value="daily">Every working day</option><option value="weekdays">Selected days of the week</option><option value="weekly">Once a week</option><option value="monthly">Once a month</option></select></label>
      {['weekdays', 'weekly'].includes(v.frequency) && <label>Days<div className="row wrap">{DAYS.map((d, n) => <label key={d} className="small" style={{ display: 'flex', gap: 4 }}><input type="checkbox" checked={v.weekdays.includes(n)} onChange={e => set('weekdays', e.target.checked ? [...v.weekdays, n] : v.weekdays.filter((x: number) => x !== n))} />{d}</label>)}</div></label>}
      {v.frequency === 'monthly' && <label>Day of month<input type="number" min={1} max={31} value={v.month_day ?? 1} onChange={e => set('month_day', e.target.value)} /></label>}
      <label>Due by<input type="time" value={v.due_time} onChange={e => set('due_time', e.target.value)} /></label>
      <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!v.review_required} onChange={e => set('review_required', e.target.checked)} />Manager must review every submission (otherwise only issues go to the manager)</label>
      <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!v.skip_off_days} onChange={e => set('skip_off_days', e.target.checked)} />Skip weekly off &amp; holidays</label>
      <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!v.is_active} onChange={e => set('is_active', e.target.checked)} />Active</label>
      <label style={{ gridColumn: '1 / -1' }}>Description<textarea rows={2} value={v.description ?? ''} onChange={e => set('description', e.target.value)} /></label>
    </div>
    <h4 className="mt">Items</h4>
    {v.items.map((i: any, n: number) => <div key={n} className="card mb" style={{ padding: 10 }}><div className="row wrap" style={{ gap: 6 }}>
      <b>{n + 1}.</b><input style={{ flex: 2, minWidth: 200 }} placeholder="What to check / do" value={i.title} onChange={e => setI(n, 'title', e.target.value)} />
      <select value={i.kind} onChange={e => setI(n, 'kind', e.target.value)}><option value="check">Tick</option><option value="number">Reading (number)</option><option value="text">Write</option></select>
      {i.kind === 'number' && <><input style={{ width: 70 }} placeholder="unit" value={i.unit ?? ''} onChange={e => setI(n, 'unit', e.target.value)} /><input style={{ width: 70 }} type="number" placeholder="min" value={i.min_value ?? ''} onChange={e => setI(n, 'min_value', e.target.value)} /><input style={{ width: 70 }} type="number" placeholder="max" value={i.max_value ?? ''} onChange={e => setI(n, 'max_value', e.target.value)} /></>}
      <select value={i.evidence} onChange={e => setI(n, 'evidence', e.target.value)}><option value="none">No photo</option><option value="optional">Photo optional</option><option value="required">Photo required</option></select>
      <label className="small" style={{ display: 'flex', gap: 4 }}><input type="checkbox" checked={!!i.required} onChange={e => setI(n, 'required', e.target.checked)} />Required</label>
      <button className="btn sm" onClick={() => move(n, -1)}><I.ArrowUp size={12} /></button><button className="btn sm" onClick={() => move(n, 1)}><I.ArrowDown size={12} /></button>
      <button className="btn sm" onClick={() => setV((o: any) => ({ ...o, items: o.items.filter((_: any, j: number) => j !== n) }))}><I.Trash2 size={12} /></button></div>
      <div className="row wrap mt" style={{ gap: 6 }}><input style={{ flex: 1, minWidth: 200 }} placeholder="Instructions (optional)" value={i.instructions ?? ''} onChange={e => setI(n, 'instructions', e.target.value)} />
        {i.kind === 'number' && <select value={i.link} onChange={e => setI(n, 'link', e.target.value)}>{LINKS.map(([k, l]) => <option key={k} value={k}>Posts to: {l}</option>)}</select>}
        {i.link === 'stock_use' && <select value={i.material_id ?? ''} onChange={e => setI(n, 'material_id', e.target.value || null)}><option value="">Material… (stock not updated until chosen)</option>{m.materials.map((x: any) => <option key={x.id} value={x.id}>{x.name} ({x.unit})</option>)}</select>}</div>
    </div>)}
    <button className="btn sm" onClick={() => set('items', [...v.items, { title: '', kind: 'check', required: true, evidence: 'none', link: 'none' }])}><I.Plus size={13} />Add item</button>
  </Modal>;
}

function Templates() {
  const toast = useToast(); const { can } = useApp(); const t = useLoad<any[]>('/checklists/templates?all=1'); const [edit, setEdit] = useState<any>(null); const [pv, setPv] = useState<any>(null);
  const emps = useLoad<any[]>('/checklists/masters/employees');
  const add = async (tid: number, employee_id: number, mode: string) => { try { await post(`/checklists/templates/${tid}/people`, { employee_id, mode }); t.reload(); } catch (e: any) { toast(e.message, true); } };
  return <>
    <div className="row mb"><div className="small muted">A checklist linked to a designation / department reaches everyone in it automatically – new joiners too. Add or leave out single people below.</div><span className="right" /><button className="btn primary" onClick={() => setEdit({})}><I.Plus size={14} />New checklist</button></div>
    {(t.data ?? []).map(x => <div key={x.id} className="card mb" style={{ opacity: x.is_active ? 1 : .6 }}><div className="card-b">
      <div className="row"><div><b>{x.name}</b> <span className="small muted">v{x.version}</span>{!x.is_active && <Badge c="b-gray">inactive</Badge>}
        <div className="small muted">{x.designation ?? 'any designation'} · {x.department ?? 'any department'} · {x.frequency === 'daily' ? 'every working day' : x.frequency === 'monthly' ? `monthly (day ${x.month_day})` : (x.weekdays ?? []).map((d: number) => DAYS[d]).join(', ')} · due {String(x.due_time).slice(0, 5)}{x.review_required ? ' · manager reviews all' : ''}</div></div>
        <span className="right" />
        <button className="btn sm" onClick={async () => setPv({ t: x, r: await get(`/checklists/templates/${x.id}/preview`) })}><I.Users size={13} />Who gets it</button>
        <button className="btn sm" onClick={async () => { await post(`/checklists/templates/${x.id}/duplicate`, {}); toast('Copied (inactive)'); t.reload(); }}><I.Copy size={13} />Copy</button>
        <button className="btn sm" onClick={async () => { await put(`/checklists/templates/${x.id}`, { is_active: !x.is_active }); t.reload(); }}>{x.is_active ? 'Deactivate' : 'Activate'}</button>
        <button className="btn sm primary" onClick={() => setEdit(x)}><I.Pencil size={13} />Edit</button></div>
      {!x.designation_id && !x.department_id && !x.people.some((p: any) => p.mode === 'include') && x.is_active && <div className="note mt">Not given to anyone yet – choose a designation (Edit) or add people.</div>}
      <div className="small mt">{x.items.map((i: any) => i.title).join(' · ')}</div>
      <div className="row wrap mt" style={{ gap: 6 }}>{x.people.map((p: any) => <Badge key={p.id} c={p.mode === 'include' ? 'b-blue' : 'b-gray'}>{p.mode === 'include' ? '+' : '−'} {p.employee} <button className="link-btn" onClick={() => add(x.id, p.employee_id, 'remove')}>×</button></Badge>)}
        <select className="btn sm" value="" onChange={e => e.target.value && add(x.id, Number(e.target.value), 'include')}><option value="">+ add a person</option>{(emps.data ?? []).map(e => <option key={e.id} value={e.id}>{e.name} ({e.employee_code})</option>)}</select>
        <select className="btn sm" value="" onChange={e => e.target.value && add(x.id, Number(e.target.value), 'exclude')}><option value="">− leave someone out</option>{(emps.data ?? []).map(e => <option key={e.id} value={e.id}>{e.name} ({e.employee_code})</option>)}</select></div>
    </div></div>)}
    {edit && <TemplateEditor t={edit} onClose={() => setEdit(null)} onSaved={t.reload} />}
    {pv && <Modal title={`Who gets “${pv.t.name}” on ${fmtDate(pv.r.date)}`} onClose={() => setPv(null)}>{pv.r.employees.length ? pv.r.employees.map((e: any) => <div key={e.id} className="kv"><span>{e.name}</span><span className="muted">{e.employee_code}</span></div>) : <div className="muted">Nobody today (check designation, days and weekly offs).</div>}</Modal>}
  </>;
}

function Report() {
  const [f, setF] = useState(today().slice(0, 8) + '01'); const [t, setT] = useState(today()); const r = useLoad<any>(`/checklists/report?from=${f}&to=${t}`, [f, t]);
  return <>
    <div className="row mb"><input type="date" value={f} onChange={e => setF(e.target.value)} /><input type="date" value={t} onChange={e => setT(e.target.value)} /></div>
    {r.data && <div className="grid g2">
      <div className="card"><div className="card-b"><b>By department</b><table className="tbl mt"><thead><tr><th>Department</th><th>Done</th><th>Missed</th><th>Issues</th></tr></thead><tbody>{r.data.departments.map((d: any) => <tr key={d.department}><td>{d.department}</td><td>{d.percent}% ({d.done}/{d.total})</td><td>{d.missed}</td><td>{d.issues}</td></tr>)}</tbody></table></div></div>
      <div className="card"><div className="card-b"><b>Consumption entered (stock items)</b><table className="tbl mt"><thead><tr><th>Item</th><th>Total</th><th>Days</th></tr></thead><tbody>{r.data.consumption.map((c: any) => <tr key={c.title + c.unit}><td>{c.title}</td><td>{c.qty} {c.unit ?? ''}</td><td>{c.days}</td></tr>)}</tbody></table></div></div>
      <div className="card" style={{ gridColumn: '1 / -1' }}><div className="card-b"><b>By person (lowest first)</b><table className="tbl mt"><thead><tr><th>Employee</th><th>Department</th><th>Done</th><th>Issues</th></tr></thead><tbody>{r.data.people.map((p: any) => <tr key={p.id}><td>{p.employee} <span className="muted small">{p.employee_code}</span></td><td>{p.department}</td><td><Badge c={p.percent >= 90 ? 'b-green' : p.percent >= 60 ? 'b-amber' : 'b-red'}>{p.percent}%</Badge> {p.done}/{p.total}</td><td>{p.issues}</td></tr>)}</tbody></table></div></div>
    </div>}
  </>;
}

export function ChecklistsPage() {
  const { me } = useApp(); const company = !!me && (me.permissions?.includes('*') || ['super_admin', 'admin', 'founder', 'director', 'hr_manager'].includes(me.role));
  const [tab, setTab] = useState('board');
  return <>
    <PageHead title="Daily work checklists" sub="Designation-wise checklists for drivers, office, pantry, housekeeping, security and every department – issues go to the manager." />
    <Tabs tabs={[['board', 'Today'], ['report', 'Report'], ...(company ? [['templates', 'Checklist templates']] as [string, string][] : [])]} value={tab} onChange={setTab} />
    <div className="mt">{tab === 'board' && <Board />}{tab === 'report' && <Report />}{tab === 'templates' && <Templates />}</div>
  </>;
}
