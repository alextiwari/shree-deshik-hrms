'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import Link from 'next/link';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { ResourceTable } from '@/components/ResourcePage';
import { Badge, ErrorBox, Modal, PageHead, Person, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { ApplyLeave, CATEGORY, ENTRY_LABEL, KIND_LABEL } from '@/components/Leave';
import { get, post, patch, put, fmtDate, fmtDT, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const YEAR = Number(today().slice(0, 4));
const catName = (k: string) => CATEGORY.find(c => c[0] === k)?.[1] ?? k;

function Dashboard({ go }: { go: (t: string) => void }) {
  const { data: d } = useLoad<any>('/leave/hr/dashboard'); if (!d) return <div className="empty">Loading…</div>;
  return <>
    <div className="grid g4">
      <Stat icon={<I.Plane size={20} />} label="On leave today" value={d.on_leave_count} sub={`${d.wfh_today} working from home`} onClick={() => go('requests')} />
      <Stat icon={<I.Hourglass size={20} />} label="Pending approvals" value={d.pending_total} sub={d.pending_by_level.map((p: any) => `${p.approver_kind.replace(/_/g, ' ')}: ${p.n}`).join(' · ') || 'none'} color="var(--c-warning)" onClick={() => go('requests')} />
      <Stat icon={<I.Wallet size={20} />} label="LWP this month" value={`${d.month.lwp_days} d`} sub={`${d.month.paid_days} paid leave days · ${d.month.employees} employees`} color="var(--c-secondary)" />
      <Stat icon={<I.AlertTriangle size={20} />} label="Unauthorized absence" value={d.unauthorized.open} sub={`${d.unauthorized.contacted} contacted · ${d.unauthorized.this_month} this month`} color="var(--c-danger)" onClick={() => go('unauthorized')} />
    </div>
    {d.alerts.length > 0 && <div className="warn mt"><b>Fix these so leave reaches the right approver:</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{d.alerts.map((a: any) => <li key={a.issue}>{a.issue}: <b>{a.n}</b></li>)}</ul></div>}
    <div className="grid g2 mt">
      <div className="card"><div className="card-h"><h3>Away today</h3></div><div className="card-b">{d.on_leave_today.length ? d.on_leave_today.map((l: any) => <div key={l.id} className="kv"><span><b>{l.name}</b> <span className="small muted">{l.department ?? ''}{l.site ? ' · ' + l.site : ''}</span></span><span><Badge c={l.request_kind === 'wfh' ? 'b-blue' : 'b-navy'}>{l.request_kind === 'wfh' ? 'WFH' : l.code ?? KIND_LABEL[l.request_kind]}</Badge>{l.half_day_session && <span className="small muted"> ½</span>}</span></div>) : <span className="muted small">Everyone is in today.</span>}</div></div>
      <div className="card"><div className="card-h"><h3>Balances {d.year} (all employees)</h3></div><div className="card-b"><table className="tbl"><thead><tr><th>Leave</th><th className="num">Credited</th><th className="num">Used</th><th className="num">Available</th></tr></thead><tbody>{d.balances_by_type.map((b: any) => <tr key={b.code}><td><b style={{ color: b.color }}>{b.code}</b> {b.name}</td><td className="num">{b.allocated}</td><td className="num">{b.used}</td><td className="num"><b>{b.available}</b></td></tr>)}</tbody></table></div></div>
      <div className="card"><div className="card-h"><h3>Compensatory off</h3></div><div className="card-b"><div className="kv"><span>Claims waiting</span><b>{d.comp_off.pending_claims}</b></div><div className="kv"><span>Unused comp-off days</span><b>{d.comp_off.open_days}</b></div><div className="kv"><span>Expiring in 7 days</span><b style={{ color: d.comp_off.expiring_7d ? 'var(--c-warning)' : undefined }}>{d.comp_off.expiring_7d}</b></div></div></div>
      <div className="card"><div className="card-h"><h3>Holidays & year-end</h3></div><div className="card-b">
        <div className="kv"><span>Paid national/festival holidays {d.year}</span><b style={{ color: d.holidays.festival_paid < d.holidays.required ? 'var(--c-danger)' : 'var(--c-success)' }}>{d.holidays.festival_paid} / {d.holidays.required}</b></div>
        <div className="kv"><span>Last year opening</span><span>{d.last_year_run ? <>{d.last_year_run.year} <Badge s={d.last_year_run.status} /> <span className="small muted">{fmtDT(d.last_year_run.created_at)}{d.last_year_run.auto ? ' (automatic)' : ''}</span></> : <span className="muted">not run yet</span>}</span></div>
        <button className="btn sm mt" onClick={() => go('year')}>Year-end & EL →</button></div></div>
    </div>
  </>;
}

function Requests() {
  const toast = useToast(); const [q, setQ] = useState<any>({ status: 'pending' }); const [enter, setEnter] = useState<any>(null); const [open, setOpen] = useState<any>(null); const [reason, setReason] = useState('');
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as any).toString();
  const req = useLoad<any[]>(`/leave-requests?${qs}`, [qs]); const emps = useLoad<any[]>('/employees');
  return <div className="card">
    <DataTable rows={req.data} loading={req.loading} exportName="leave-requests" onRow={async r => setOpen({ r, t: await get(`/leave-requests/${r.id}/trail`) })}
      filters={<><select value={q.status} onChange={e => setQ({ ...q, status: e.target.value })}><option value="">All statuses</option>{['pending', 'approved', 'rejected', 'cancelled'].map(s => <option key={s}>{s}</option>)}</select>
        <select value={q.staff_category ?? ''} onChange={e => setQ({ ...q, staff_category: e.target.value })}><option value="">All staff</option>{CATEGORY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input type="date" value={q.from ?? ''} onChange={e => setQ({ ...q, from: e.target.value })} title="From" /><input type="date" value={q.to ?? ''} onChange={e => setQ({ ...q, to: e.target.value })} title="To" /></>}
      actions={<select className="btn primary" value="" onChange={e => setEnter(Number(e.target.value))}><option value="">+ Enter leave for…</option>{(emps.data ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}</select>}
      cols={[{ key: 'request_no', label: 'Request', render: r => <span className="mono small">{r.request_no}</span> }, { key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={`${r.employee_code} · ${catName(r.staff_category)}${r.site ? ' · ' + r.site : r.department ? ' · ' + r.department : ''}`} /> },
        { key: 'request_kind', label: 'Leave', render: r => <div><Badge c={r.is_emergency ? 'b-red' : 'b-navy'}>{r.type_code ?? KIND_LABEL[r.request_kind]}</Badge> <span className="small">{KIND_LABEL[r.request_kind]}</span>{r.is_emergency && <div className="small" style={{ color: 'var(--c-danger)' }}>emergency</div>}</div> },
        { key: 'from_date', label: 'When', render: r => <div>{fmtDate(r.from_date)}{r.to_date !== r.from_date && ` → ${fmtDate(r.to_date)}`}<div className="small muted">{r.half_day_session?.replace('_', ' ') ?? (r.hours ? `${r.hours} h` : '')}{r.notice_days != null ? ` · ${r.notice_days}d notice` : ''}</div></div> },
        { key: 'days', label: 'Days', num: true }, { key: 'reason', label: 'Reason', render: r => <span className="small">{r.reason}</span> },
        { key: 'is_paid', label: 'Pay', render: r => r.is_paid == null ? '—' : r.is_paid ? <Badge c="b-green">paid</Badge> : <Badge c="b-red">LWP</Badge> },
        { key: 'status', label: 'Status', render: r => <div><Badge s={r.status} />{r.pending_level && <div className="small muted">{r.pending_level.replace(/:pending/g, '').replace(/_/g, ' ')}</div>}{r.statutory_refusal && <div className="small" style={{ color: 'var(--c-danger)' }}>refused ≥15d notice</div>}</div> }]} />
    {enter && <ApplyLeave employeeId={enter} onClose={() => setEnter(null)} onDone={() => { setEnter(null); req.reload(); }} />}
    {open && <Modal title={`${open.r.request_no} – ${open.r.employee_name}`} onClose={() => setOpen(null)} footer={['pending', 'approved'].includes(open.r.status) ? <><input placeholder="Reason for cancelling (required)" value={reason} onChange={e => setReason(e.target.value)} style={{ flex: 1 }} /><button className="btn danger" disabled={!reason} onClick={async () => { try { await post(`/leave-requests/${open.r.id}/cancel`, { reason }); toast('Cancelled – balance restored'); setOpen(null); setReason(''); req.reload(); } catch (e: any) { toast(e.message, true); } }}>Cancel leave</button></> : undefined}>
      <p className="small">{open.r.reason}</p>
      {open.t.map((s: any) => <div key={s.id} className="kv"><span><b>Level {s.step_index + 1}: {s.approver_kind.replace(/_/g, ' ')}</b><div className="small muted">{s.approver_email}{s.comment && ` — “${s.comment}”`}</div></span><span><Badge s={s.status} /><div className="small muted">{fmtDT(s.decided_at)}</div></span></div>)}
      {!open.t.length && <div className="note">{open.r.decision_comment ?? 'Entered and approved directly by HR.'}</div>}
      {open.r.cancel_reason && <div className="note mt">Cancelled: {open.r.cancel_reason}</div>}
    </Modal>}
  </div>;
}

function Balances() {
  const toast = useToast(); const [year, setYear] = useState(YEAR); const [code, setCode] = useState('');
  const b = useLoad<any[]>(`/leave/balances?year=${year}`, [year]); const [adj, setAdj] = useState<any>(null); const [err, setErr] = useState<any>(null); const [led, setLed] = useState<any>(null);
  const rows = (b.data ?? []).filter(r => !code || r.code === code);
  return <div className="card">
    <DataTable rows={rows} loading={b.loading} exportName={`leave-balances-${year}`} onRow={async r => setLed({ r, rows: await get(`/leave/ledger?employee_id=${r.employee_id}&year=${year}`) })}
      filters={<><select value={year} onChange={e => setYear(Number(e.target.value))}>{[YEAR + 1, YEAR, YEAR - 1, YEAR - 2].map(y => <option key={y}>{y}</option>)}</select><select value={code} onChange={e => setCode(e.target.value)}><option value="">All leave types</option>{[...new Set((b.data ?? []).map(r => r.code))].map(c => <option key={c}>{c}</option>)}</select></>}
      cols={[{ key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={`${r.employee_code} · ${r.department ?? ''}`} /> }, { key: 'code', label: 'Leave', render: r => <b>{r.code}</b> },
        { key: 'allocated', label: 'Credited', num: true }, { key: 'carried_forward', label: 'of which b/f', num: true }, { key: 'used', label: 'Used', num: true }, { key: 'lapsed', label: 'Lapsed', num: true }, { key: 'pending', label: 'Pending', num: true },
        { key: 'available', label: 'Available', num: true, render: r => <b>{r.available}</b> },
        { key: 'x', label: '', render: r => r.code !== 'CO' && <button className="btn sm" onClick={e => { e.stopPropagation(); setErr(null); setAdj({ employee_id: r.employee_id, leave_type_id: r.leave_type_id, year, name: r.employee_name, code: r.code, available: r.available, entry_type: 'adjustment' }); }}>Adjust</button> }]} />
    {adj && <Modal title={`Adjust ${adj.code} – ${adj.name} (${adj.year})`} onClose={() => setAdj(null)} footer={<button className="btn primary" disabled={!adj.days || !adj.reason} onClick={async () => { try { const r = await post('/leave/balances/adjust', { ...adj, days: Number(adj.days) }); toast(`Balance ${r.before} → ${r.after}`); setAdj(null); b.reload(); } catch (e) { setErr(e); } }}>Save</button>}>
      <ErrorBox e={err} /><p>Available now: <b>{adj.available}</b></p>
      <div className="form"><div className="fld"><label>Type</label><select value={adj.entry_type} onChange={e => setAdj({ ...adj, entry_type: e.target.value })}><option value="adjustment">Correction (+/−)</option><option value="grant">Grant (e.g. Maternity / Paternity entitlement)</option></select></div>
        <div className="fld"><label>Days (+ add, − remove)</label><input type="number" step="0.5" value={adj.days ?? ''} onChange={e => setAdj({ ...adj, days: e.target.value })} /></div>
        <div className="fld span2"><label>Reason (kept in the ledger & audit log)</label><textarea value={adj.reason ?? ''} onChange={e => setAdj({ ...adj, reason: e.target.value })} /></div></div></Modal>}
    {led && <Modal size="lg" title={`Leave ledger – ${led.r.employee_name} ${year}`} onClose={() => setLed(null)}><table className="tbl"><thead><tr><th>Leave</th><th>When</th><th>Entry</th><th className="num">Days</th><th className="num">Balance</th><th>Details</th><th>By</th></tr></thead>
      <tbody>{led.rows.map((r: any) => <tr key={r.id}><td><b>{r.code}</b></td><td className="small">{fmtDT(r.created_at)}</td><td>{ENTRY_LABEL[r.entry_type] ?? r.entry_type}</td><td className="num" style={{ color: r.days < 0 ? 'var(--c-danger)' : 'var(--c-success)' }}>{r.days > 0 ? '+' : ''}{r.days}</td><td className="num"><b>{r.running_balance}</b></td><td className="small">{r.note}</td><td className="small muted">{r.created_by_email ?? 'system'}</td></tr>)}</tbody></table></Modal>}
  </div>;
}

function CompOff() {
  const [st, setSt] = useState('');
  const l = useLoad<any[]>(`/comp-off${st ? '?status=' + st : ''}`, [st]);
  return <div className="card"><DataTable rows={l.data} loading={l.loading} exportName="comp-off" filters={<select value={st} onChange={e => setSt(e.target.value)}><option value="">All</option>{['pending', 'approved', 'rejected'].map(s => <option key={s}>{s}</option>)}</select>}
    cols={[{ key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={r.employee_code} /> }, { key: 'work_date', label: 'Worked on', render: r => fmtDate(r.work_date) }, { key: 'day_kind', label: 'Day', render: r => <Badge c={r.day_kind === 'festival_holiday' ? 'b-orange' : 'b-navy'} s={r.day_kind} /> },
      { key: 'worked_minutes', label: 'Worked', render: r => r.worked_minutes ? `${Math.floor(r.worked_minutes / 60)}h ${r.worked_minutes % 60}m` : '—' }, { key: 'days', label: 'Earned', num: true }, { key: 'remaining', label: 'Left', num: true },
      { key: 'expires_on', label: 'Expires', render: r => r.expires_on ? fmtDate(r.expires_on) : '—' }, { key: 'double_wages_amount', label: 'Double wages', render: r => r.double_wages_amount ? `₹${r.double_wages_amount}` : '—' }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }]} />
    <div className="note m-2 small" style={{ margin: 12 }}>Claims are approved in <Link href="/approvals/">My Approvals</Link>. Expired comp-off is removed automatically every day.</div></div>;
}

function Unauthorized() {
  const toast = useToast(); const [st, setSt] = useState('open'); const l = useLoad<any[]>(`/leave/unauthorized${st ? '?status=' + st : ''}`, [st]); const [o, setO] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const types = useLoad<any[]>('/m/leave_types');
  const save = async (body: any) => { try { await patch(`/leave/unauthorized/${o.id}`, body); toast('Saved'); setO(null); l.reload(); } catch (e) { setErr(e); } };
  return <div className="card"><DataTable rows={l.data} loading={l.loading} exportName="unauthorized-absence" onRow={r => { setErr(null); setO({ ...r }); }}
    filters={<><select value={st} onChange={e => setSt(e.target.value)}><option value="">All</option>{['open', 'contacted', 'explained', 'regularized', 'converted_lwp', 'disciplinary', 'closed'].map(s => <option key={s}>{s}</option>)}</select>
      <button className="btn sm" onClick={async () => { const r = await post('/leave/jobs/unauthorized', {}); toast(`${r.marked} new for ${r.date}`); l.reload(); }}>Check yesterday now</button></>}
    cols={[{ key: 'absence_date', label: 'Date', render: r => <b>{fmtDate(r.absence_date)}</b> }, { key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={`${r.employee_code} · ${r.site ?? r.department ?? ''}`} /> }, { key: 'phone', label: 'Phone', render: r => r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : '—' },
      { key: 'explanation', label: 'Explanation', render: r => <span className="small">{r.explanation ?? '—'}</span> }, { key: 'status', label: 'Status', render: r => <div><Badge s={r.status} />{r.request_no && <div className="small muted">{r.request_no}</div>}</div> }]} />
    {o && <Modal title={`${o.employee_name} – absent ${fmtDate(o.absence_date)}`} onClose={() => setO(null)} footer={<>
      <button className="btn" onClick={() => save({ status: 'contacted', explanation: o.explanation, hr_note: o.hr_note })}>Mark contacted</button>
      <button className="btn" onClick={() => save({ status: 'explained', explanation: o.explanation, hr_note: o.hr_note })}>Save explanation</button>
      <button className="btn primary" onClick={async () => { try { await post(`/leave/unauthorized/${o.id}/convert`, { leave_type_id: o.leave_type_id || undefined, comment: o.hr_note || o.explanation || 'Regularised by HR' }); toast('Regularised'); setO(null); l.reload(); } catch (e) { setErr(e); } }}>Regularise as leave</button></>}>
      <ErrorBox e={err} />
      <div className="form"><div className="fld span2"><label>Employee’s explanation</label><textarea value={o.explanation ?? ''} onChange={e => setO({ ...o, explanation: e.target.value })} /></div>
        <div className="fld span2"><label>HR note</label><input value={o.hr_note ?? ''} onChange={e => setO({ ...o, hr_note: e.target.value })} /></div>
        <div className="fld span2"><label>Regularise as</label><select value={o.leave_type_id ?? ''} onChange={e => setO({ ...o, leave_type_id: Number(e.target.value) || undefined })}><option value="">Leave Without Pay (default)</option>{(types.data ?? []).filter((t: any) => t.is_active && t.code !== 'PERM' && t.code !== 'LWP').map((t: any) => <option key={t.id} value={t.id}>{t.name} (uses balance)</option>)}</select></div></div>
      <div className="note mt small">Salary for an unauthorized day follows payroll rules (unpaid unless regularised as paid leave). Disciplinary action only after the explanation is recorded (due process).</div>
      {(o.explanation || o.status === 'explained') && <button className="btn danger sm mt" onClick={() => save({ status: 'disciplinary', explanation: o.explanation, hr_note: o.hr_note })}>Refer for disciplinary action</button>}
    </Modal>}
  </div>;
}

function Settings() {
  const toast = useToast(); const s = useLoad<any>('/leave/settings'); const [v, setV] = useState<any>(null); const [err, setErr] = useState<any>(null);
  if (!s.data) return <div className="empty">Loading…</div>;
  const val = v ?? s.data.values;
  return <div className="card card-b"><ErrorBox e={err} />
    <div className="form">{Object.entries(s.data.schema).map(([k, sp]: any) => <div key={k} className="fld"><label>{sp.label}</label>
      {sp.type === 'bool' ? <select value={String(val[k])} onChange={e => setV({ ...val, [k]: e.target.value === 'true' })}><option value="true">Yes</option><option value="false">No</option></select>
        : sp.type === 'enum' ? <select value={val[k]} onChange={e => setV({ ...val, [k]: e.target.value })}>{sp.values.map((x: string) => <option key={x}>{x}</option>)}</select>
          : <input type="number" step={sp.type === 'int' ? 1 : 0.5} min={sp.min} max={sp.max} value={val[k]} onChange={e => setV({ ...val, [k]: Number(e.target.value) })} />}</div>)}</div>
    <div className="row mt"><span className="small muted">Leave type rules (quota, notice, carry forward, half day, documents) are in the “Leave types” tab. Every change is audited.</span>
      <button className="btn primary right" disabled={!v} onClick={async () => { try { await put('/leave/settings', v); toast('Leave policy saved'); setV(null); s.reload(); } catch (e) { setErr(e); } }}>Save policy</button></div></div>;
}

function Holidays() {
  const toast = useToast(); const [y, setY] = useState(YEAR); const c = useLoad<any>(`/leave/holidays/check/${y}`, [y]);
  return <>
    {c.data && <div className={c.data.ok ? 'note mb' : 'warn mb'}><div className="row"><span><b>{y}:</b> {c.data.paid_festival_holidays} of {c.data.required} paid festival / national holidays published.{c.data.missing_compulsory.length > 0 && <> Missing compulsory: {c.data.missing_compulsory.map(fmtDate).join(', ')}.</>} The 5 festival holidays must be agreed and published before the year begins.</span>
      <select className="right" value={y} onChange={e => setY(Number(e.target.value))}>{[YEAR, YEAR + 1].map(x => <option key={x}>{x}</option>)}</select>
      {c.data.missing_compulsory.length > 0 && <button className="btn sm primary" onClick={async () => { const r = await post(`/leave/holidays/statutory/${y}`); toast(`Added ${r.added.join(', ') || 'nothing'}`); c.reload(); }}>Add 26 Jan, 15 Aug, 2 Oct</button>}</div></div>}
    <ResourceTable resource="holidays" title="Holiday" writePerm={['leave.manage']} defaults={{ scope: 'company', is_paid: true, holiday_type: 'festival' }}
      cols={[{ key: 'holiday_date', label: 'Date', render: (r: any) => <b>{fmtDate(r.holiday_date)}</b> }, { key: 'name', label: 'Holiday' }, { key: 'holiday_type', label: 'Type', render: (r: any) => <Badge c={r.holiday_type === 'national' ? 'b-navy' : 'b-orange'} s={r.holiday_type} /> }, { key: 'scope', label: 'Applies to', render: (r: any) => <Badge c="plain" s={r.scope} /> }, { key: 'is_paid', label: 'Paid', render: (r: any) => r.is_paid ? 'Yes' : 'No' }, { key: 'is_compulsory', label: 'Compulsory', render: (r: any) => r.is_compulsory ? '✓' : '' }]}
      fields={[{ name: 'holiday_date', label: 'Date', type: 'date', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'holiday_type', label: 'Type', type: 'select', options: [['national', 'National (26 Jan / 15 Aug / 2 Oct)'], ['festival', 'Festival holiday'], ['optional', 'Optional'], ['site', 'Site holiday'], ['other', 'Other']] },
        { name: 'scope', label: 'Scope', type: 'select', options: [['company', 'Whole company'], ['department', 'Department'], ['site', 'Site'], ['employee', 'Individual employee']] }, { name: 'department_id', label: 'Department', type: 'select', source: '/m/departments', showIf: (v: any) => v.scope === 'department' }, { name: 'site_id', label: 'Site', type: 'select', source: '/m/sites', showIf: (v: any) => v.scope === 'site' },
        { name: 'employee_id', label: 'Employee', type: 'select', source: '/employees', sourceLabel: (e: any) => e.full_name, showIf: (v: any) => v.scope === 'employee' }, { name: 'is_paid', label: 'Paid holiday', type: 'bool' }, { name: 'is_compulsory', label: 'Compulsory (work = double wages + comp-off)', type: 'bool' }]} /></>;
}

function YearEnd() {
  const toast = useToast(); const [y, setY] = useState(YEAR); const runs = useLoad<any[]>('/leave/year-end/runs'); const [p, setP] = useState<any>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<any>(null);
  const fc = useLoad<any[]>(`/leave/el-forecast?year=${YEAR}`);
  return <>
    <div className="card card-b"><div className="row"><b>Open leave year</b><select value={y} onChange={e => { setY(Number(e.target.value)); setP(null); }}>{[YEAR + 1, YEAR, YEAR - 1].map(x => <option key={x}>{x}</option>)}</select>
      <button className="btn" disabled={busy} onClick={async () => { setBusy(true); setErr(null); try { setP(await get(`/leave/year-end/${y}/preview`)); } catch (e) { setErr(e); } setBusy(false); }}><I.Eye size={14} />Preview</button>
      {p && <button className="btn primary" disabled={busy} onClick={async () => { if (!confirm(`Post year opening for ${y}? Lapses unused CL/SL of ${y - 1}, credits CL/SL for ${y}, posts EL earned in ${y - 1} with the carry-forward limit.`)) return; setBusy(true); try { const r = await post(`/leave/year-end/${y}/run`, { confirm: true }); toast(`${r.summary.credited} credits posted, ${r.summary.lapsed_days} days lapsed, ${r.summary.el_accrued_days} EL earned`); setP(null); runs.reload(); } catch (e) { setErr(e); } setBusy(false); }}><I.Play size={14} />Run now</button>}</div>
      <div className="small muted mt">Runs automatically in January when “auto year opening” is on. Safe to run again — nothing is credited or lapsed twice.</div><ErrorBox e={err} /></div>
    {p && <div className="card mt"><div className="card-h"><h3>Preview {y}: {p.summary.employees} employees · {p.summary.lapsed_days} days lapse · {p.summary.el_accrued_days} EL earned · {p.summary.el_cap_excess_days} above limit</h3></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th><th>Days worked {y - 1}</th><th>EL eligible</th><th>Actions</th></tr></thead><tbody>{p.rows.map((r: any) => <tr key={r.employee_id}><td><b>{r.name}</b> <span className="small muted">{r.employee_code}</span>{r.error && <div className="err small">{r.error}</div>}</td>
        <td>{r.el ? `${r.el.worked}${r.el.counted_leave ? ` + ${r.el.counted_leave} leave` : ''}` : '—'}</td><td>{r.el ? (r.el.eligible ? <Badge c="b-green">yes · {r.el.accrual} d</Badge> : <Badge c="plain">no ({r.el.eligibility_days}/{r.el.threshold})</Badge>) : '—'}</td>
        <td className="small">{r.actions.map((a: any, i: number) => <div key={i}>{a.code}: {a.type === 'credit' ? `+${a.days} credit` : a.type === 'lapse' ? `${a.days} lapse` : a.type === 'el' ? `${a.opening_closing} + ${a.accrual} earned → ${a.carried} carried${a.excess ? `, ${a.excess} ${a.excess_treatment === 'encashment_due' ? 'to encash' : 'lapse above limit'}` : ''}` : `${a.days} carried`}</div>)}</td></tr>)}</tbody></table></div></div>}
    <div className="card mt"><div className="card-h"><h3>EL eligibility so far in {YEAR}</h3><span className="small muted right">240 days worked → 1 day EL per 20 days, credited next year</span></div>
      <DataTable rows={fc.data} loading={fc.loading} exportName={`el-forecast-${YEAR}`} cols={[{ key: 'name', label: 'Employee', render: (r: any) => <Person name={r.name} sub={r.employee_code} /> }, { key: 'worked', label: 'Days worked', num: true }, { key: 'counted_leave', label: 'Leave counted', num: true }, { key: 'eligibility_days', label: 'Toward 240', num: true }, { key: 'eligible', label: 'Eligible', render: (r: any) => r.eligible ? <Badge c="b-green">yes</Badge> : <span className="muted">{Math.max(0, 240 - (r.eligibility_days ?? 0))} to go</span> }, { key: 'accrual', label: 'EL so far', num: true }]} /></div>
    <div className="card mt"><div className="card-h"><h3>Previous runs</h3></div><div className="card-b">{(runs.data ?? []).map(r => <div key={r.id} className="kv"><span><b>{r.year}</b> {r.auto ? '(automatic)' : `by ${r.run_by_email ?? ''}`}</span><span className="small">{r.summary.credited} credits · {r.summary.lapsed_days} lapsed · {r.summary.el_accrued_days} EL · <Badge s={r.status} /> {fmtDT(r.created_at)}</span></div>)}{!runs.data?.length && <span className="muted small">No runs yet.</span>}</div></div>
  </>;
}

function LeaveConsole() {
  const { can } = useApp(); const [tab, setTab] = useState('dashboard');
  const admin = can('leave.manage');
  const tabs: [string, string][] = [['dashboard', 'Dashboard'], ['requests', 'Requests'], ['balances', 'Balances & ledger'], ['comp_off', 'Comp-off'], ['unauthorized', 'Unauthorized absence'],
    ...(admin ? [['settings', 'Policy settings'], ['types', 'Leave types'], ['holidays', 'Holidays'], ['workflows', 'Approval hierarchy'], ['year', 'Year-end & EL']] as [string, string][] : [])];
  return <>
    <PageHead title="Leave Management" sub="Shree Deshik Infra leave policy · office & site staff · paid leave never reduces salary, approved LWP goes to payroll automatically">
      <Link className="btn" href="/leave/reports/"><I.FileSpreadsheet size={15} />Reports</Link><Link className="btn" href="/leave/team/"><I.UsersRound size={15} />Team view</Link><Link className="btn" href="/leave/my/"><I.User size={15} />My leave</Link>
    </PageHead>
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    {tab === 'dashboard' && <Dashboard go={setTab} />}
    {tab === 'requests' && <Requests />}
    {tab === 'balances' && <Balances />}
    {tab === 'comp_off' && <CompOff />}
    {tab === 'unauthorized' && <Unauthorized />}
    {tab === 'settings' && <Settings />}
    {tab === 'types' && <ResourceTable resource="leave_types" title="Leave type" writePerm={['leave.manage']} defaults={{ is_paid: true, deducts_balance: true, allow_half_day: true, is_active: true, annual_quota: 0, credit_mode: 'manual', min_notice_days: 0, max_backdated_days: 7, allow_emergency: true }}
      cols={[{ key: 'code', label: 'Code', render: (r: any) => <span className="mono" style={{ color: r.color }}>{r.code}</span> }, { key: 'name', label: 'Leave type', render: (r: any) => <div><b>{r.name}</b><div className="small muted">{r.description}</div></div> },
        { key: 'is_paid', label: 'Salary', render: (r: any) => r.is_paid ? <Badge c="b-green">paid</Badge> : <Badge c="b-red">unpaid (LOP)</Badge> }, { key: 'credit_mode', label: 'Credit', render: (r: any) => <span className="small">{({ annual_fixed: `${r.annual_quota} on 1 Jan`, el_accrual: '1 per 20 days worked', comp_off: 'per comp-off claim', manual: 'granted by HR', none: 'no balance' } as any)[r.credit_mode]}</span> },
        { key: 'carry_forward', label: 'Carry fwd', render: (r: any) => r.carry_forward ? `yes${r.max_accumulation ? ` (max ${Number(r.max_accumulation)})` : ''}` : 'lapses' }, { key: 'min_notice_days', label: 'Notice', render: (r: any) => r.min_notice_days ? `${r.min_notice_days} d${r.allow_emergency ? ' (emergency ok)' : ''}` : '—' },
        { key: 'allow_half_day', label: '½ day', render: (r: any) => r.allow_half_day ? '✓' : '—' }, { key: 'encashable_on_exit', label: 'Encash F&F', render: (r: any) => r.encashable_on_exit ? '✓' : '—' }, { key: 'is_active', label: 'Status', render: (r: any) => <Badge s={r.is_active ? 'active' : 'inactive'} /> }]}
      fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'is_paid', label: 'Paid (no salary deduction)', type: 'bool' }, { name: 'deducts_balance', label: 'Uses a balance', type: 'bool' },
        { name: 'credit_mode', label: 'How it is credited', type: 'select', options: [['annual_fixed', 'Fixed days every 1 January'], ['el_accrual', 'Earned leave (days worked)'], ['comp_off', 'Compensatory off'], ['manual', 'Granted by HR'], ['none', 'No balance (e.g. LWP)']] },
        { name: 'annual_quota', label: 'Days per year', type: 'number' }, { name: 'carry_forward', label: 'Carry forward to next year', type: 'bool' }, { name: 'max_accumulation', label: 'Maximum accumulation (days)', type: 'number' },
        { name: 'min_notice_days', label: 'Apply at least … days in advance', type: 'number' }, { name: 'allow_emergency', label: 'Emergency allowed without notice', type: 'bool' }, { name: 'max_backdated_days', label: 'Can be applied up to … days after', type: 'number' },
        { name: 'allow_half_day', label: 'Half day allowed', type: 'bool' }, { name: 'allow_hourly', label: 'Hourly allowed', type: 'bool' }, { name: 'requires_attachment', label: 'Document always required', type: 'bool' }, { name: 'attachment_after_days', label: 'Document required above … days', type: 'number' },
        { name: 'encashable_on_exit', label: 'Encashed in Full & Final', type: 'bool' }, { name: 'counts_as_worked', label: 'Counts as days worked for EL eligibility', type: 'bool' }, { name: 'prorate_new_joiner', label: 'Pro-rate for mid-year joiners', type: 'bool' },
        { name: 'applicable_gender', label: 'Only for', type: 'select', options: [['', 'Everyone'], ['female', 'Women'], ['male', 'Men']] }, { name: 'sort_order', label: 'Display order', type: 'number' }, { name: 'color', label: 'Colour', type: 'color' }, { name: 'description', label: 'Description shown to employees', type: 'textarea' }, { name: 'is_active', label: 'Active', type: 'bool' }]} />}
    {tab === 'holidays' && <Holidays />}
    {tab === 'workflows' && <><div className="note mb">Policy §7 – first and final approval per staff category. Approvers: <b>department_head, project_manager, site_supervisor, reporting_manager, senior, hr, management, director, real_estate_manager, super_admin</b> or <span className="mono">user:ID</span>. A step may have a <span className="mono">"fallback"</span> used when nobody is set (e.g. project without a Project Manager). The same person never approves twice in one chain. Set Project Managers in <Link href="/projects/">Projects</Link>, Site Supervisors in <Link href="/sites/">Sites</Link> and each employee’s staff category in <Link href="/employees/">Employees</Link>.</div>
      <ResourceTable resource="approval_workflows" title="Workflow" writePerm={['workflows.manage']} defaults={{ request_type: 'leave', mode: 'sequential', is_active: true, steps: '[\n  {"approver": "project_manager", "fallback": "reporting_manager"},\n  {"approver": "hr"}\n]', notify: '["reporting_manager"]' }}
        cols={[{ key: 'name', label: 'Workflow', render: (r: any) => <b>{r.name}</b> }, { key: 'request_type', label: 'For', render: (r: any) => <Badge c="b-navy" s={r.request_type} /> }, { key: 'scope_staff_category', label: 'Staff category', render: (r: any) => r.scope_staff_category ? catName(r.scope_staff_category) : <span className="muted">all</span> },
          { key: 'steps', label: 'Approval chain', render: (r: any) => r.steps.map((s: any, i: number) => <span key={i}>{i > 0 && (r.mode === 'parallel' ? ' + ' : ' → ')}<b>{s.approver.replace(/_/g, ' ')}</b>{s.fallback && <span className="small muted"> (or {s.fallback.replace(/_/g, ' ')})</span>}</span>) },
          { key: 'scope_department_id', label: 'Department', render: (r: any) => r.scope_department_id ? `#${r.scope_department_id}` : '—' }, { key: 'is_active', label: 'Status', render: (r: any) => <Badge s={r.is_active ? 'active' : 'inactive'} /> }]}
        fields={[{ name: 'name', label: 'Name', required: true }, { name: 'request_type', label: 'Request type', type: 'select', options: [['leave', 'Leave & WFH'], ['comp_off', 'Comp-off claims'], ['expense', 'Expense claims'], ['attendance_correction', 'Attendance corrections'], ['policy_change', 'Policy changes']], required: true },
          { name: 'scope_staff_category', label: 'Only for staff category', type: 'select', options: [['', 'All'], ...CATEGORY] }, { name: 'scope_department_id', label: 'Only for department', type: 'select', source: '/m/departments' },
          { name: 'mode', label: 'Mode', type: 'select', options: [['single', 'Single level'], ['sequential', 'Level by level'], ['parallel', 'Parallel (all must approve)']] }, { name: 'steps', label: 'Approval steps (JSON)', type: 'json', required: true }, { name: 'notify', label: 'Notify only (JSON list)', type: 'json' }, { name: 'is_active', label: 'Active', type: 'bool' }]} />
      <h3 className="mt mb">Named approvers (HR, Management, Director, Real Estate Manager)</h3>
      <ResourceTable resource="org_approvers" title="Approver" writePerm={['workflows.manage']} defaults={{ approver_type: 'real_estate_manager' }}
        cols={[{ key: 'approver_type', label: 'Role in approvals', render: (r: any) => <Badge c="b-navy" s={r.approver_type} /> }, { key: 'email', label: 'User' }]}
        fields={[{ name: 'approver_type', label: 'Role', type: 'select', options: [['hr', 'HR'], ['management', 'Management'], ['director', 'Director'], ['real_estate_manager', 'Real Estate Manager'], ['company_head', 'Company head'], ['accountant', 'Accountant']], required: true }, { name: 'user_id', label: 'User', type: 'select', source: '/users', sourceLabel: (u: any) => `${u.full_name ?? u.email} (${u.email})`, required: true }]} /></>}
    {tab === 'year' && <YearEnd />}
  </>;
}
export default function Page() { return <AdminPage><LeaveConsole /></AdminPage>; }
