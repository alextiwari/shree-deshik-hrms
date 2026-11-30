'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, useLoad, useToast } from '@/components/ui';
import { post, upload, fmtDate, today } from '@/lib/api';

export const KIND_LABEL: Record<string, string> = { full_day: 'Full day', half_day: 'Half day', wfh: 'Work From Home', emergency: 'Emergency', hourly: 'Hourly permission', late_arrival: 'Late arrival', early_departure: 'Early departure', short_break: 'Short break' };
export const CATEGORY: [string, string][] = [['office_staff', 'Office Staff'], ['site_engineer', 'Site Engineer'], ['site_supervisor', 'Site Supervisor'], ['site_labour', 'Site Labour Staff'], ['senior_management', 'Senior Management']];
export const ENTRY_LABEL: Record<string, string> = { opening: 'Opening balance', annual_credit: 'Yearly credit (1 Jan)', joining_credit: 'Joining credit', el_accrual: 'EL earned (days worked ÷ 20)', carry_forward: 'Brought forward', carried_out: 'Carried to next year',
  lapse: 'Lapsed (31 Dec)', cap_excess: 'Lapsed above limit', encashment_due: 'Encashment due', debit: 'Leave taken', reversal: 'Cancelled – returned', adjustment: 'HR adjustment', grant: 'Granted by HR', comp_off_credit: 'Comp-off earned', comp_off_expiry: 'Comp-off expired', encashment: 'Encashed (F&F)' };

/** CL / SL / EL / CO … cards with available, pending and used. */
export function BalanceCards({ balances, compact }: { balances: any[]; compact?: boolean }) {
  const show = balances.filter(b => b.deducts_balance && (b.available > 0 || b.allocated > 0 || ['CL', 'SL', 'EL', 'CO'].includes(b.code)));
  return <div className={`grid ${compact ? 'g2' : 'g4'}`}>{show.map(b => <div key={b.code} className="card card-b" style={{ borderTop: `3px solid ${b.color ?? 'var(--c-primary)'}` }}>
    <div className="row"><b>{b.name}</b><span className="mono small muted right">{b.code}</span></div>
    <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6 }}>{b.available ?? '—'}<span className="small muted" style={{ fontWeight: 400 }}> days available</span></div>
    <div className="small muted">{b.credit_mode === 'comp_off' ? (b.next_expiry ? `Next expiry ${fmtDate(b.next_expiry)}` : 'Earned by working on weekly off / holiday') : <>Credited {b.allocated}{b.carried_forward ? ` (incl. ${b.carried_forward} brought forward)` : ''} · used {b.used}</>}</div>
    {b.pending > 0 && <div className="small" style={{ color: 'var(--c-warning)' }}>{b.pending} day(s) waiting for approval</div>}
    {b.max_accumulation && <div className="small muted">Maximum {Number(b.max_accumulation)} days</div>}
  </div>)}</div>;
}

/** Apply leave / WFH / permission. employeeId set = HR entering on behalf of an employee. */
export function ApplyLeave({ onClose, onDone, employeeId, balances }: { onClose: () => void; onDone: (r: any) => void; employeeId?: number; balances?: any[] }) {
  const toast = useToast(); const mine = useLoad<any[]>(employeeId || balances ? null : '/me/leave/balances');
  const types = useLoad<any[]>(employeeId ? '/m/leave_types' : null);
  const opts = (balances ?? mine.data ?? types.data ?? []).filter((b: any) => b.code !== 'PERM' && (b.is_active ?? true));
  const [f, setF] = useState<any>({ request_kind: 'full_day', from_date: today() }); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const sel = opts.find((b: any) => (b.leave_type_id ?? b.id) === f.leave_type_id);
  const isPerm = ['hourly', 'late_arrival', 'early_departure', 'short_break'].includes(f.request_kind);
  const notice = Math.round((Date.parse(f.from_date) - Date.parse(today())) / 86400000);
  const needsNotice = sel && sel.min_notice_days > 0 && notice < sel.min_notice_days;
  const submit = async () => {
    setErr(null); setBusy(true);
    try {
      let attachment_file_id; if (f.file) attachment_file_id = (await upload('/me/files?purpose=document', f.file)).id;
      const body = { ...f, file: undefined, custom: undefined, attachment_file_id, hours: f.hours ? Number(f.hours) : undefined, ...(employeeId ? { employee_id: employeeId } : {}) };
      const r = await post(employeeId ? '/leave-requests' : '/me/leave', body);
      toast(r.status === 'approved' ? `${r.request_no} entered and approved` : `${r.request_no} submitted · ${r.workflow?.pending_approvers ?? 0} approver(s) notified`); onDone(r);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return <Modal title={employeeId ? 'Enter leave for employee' : 'Apply for leave'} onClose={onClose} size="lg" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.reason} onClick={submit}><I.Send size={14} />{f.direct_approve ? 'Save & approve' : 'Submit'}</button></>}>
    <ErrorBox e={err} />
    <div className="seg mb">{['full_day', 'half_day', 'wfh', 'hourly', 'late_arrival', 'early_departure'].map(k => <button key={k} className={f.request_kind === k ? 'on' : ''} onClick={() => setF({ ...f, request_kind: k })}>{KIND_LABEL[k]}</button>)}</div>
    <div className="form">
      {!isPerm && f.request_kind !== 'wfh' && <div className="fld span2"><label>Leave type</label><select value={f.leave_type_id ?? ''} onChange={e => setF({ ...f, leave_type_id: Number(e.target.value) || undefined })}>
        <option value="">Select…</option>{opts.filter((b: any) => f.request_kind !== 'half_day' || b.allow_half_day).map((b: any) => <option key={b.leave_type_id ?? b.id} value={b.leave_type_id ?? b.id}>{b.name} {b.is_paid ? '' : '(unpaid – salary deducted)'}{b.available != null && b.deducts_balance ? ` · ${b.usable ?? b.available} available` : ''}</option>)}</select>
        {sel?.description && <div className="hint">{sel.description}</div>}</div>}
      <div className="fld"><label>{['full_day', 'wfh'].includes(f.request_kind) ? 'From' : 'Date'}</label><input type="date" value={f.from_date} onChange={e => setF({ ...f, from_date: e.target.value })} /></div>
      {['full_day', 'wfh'].includes(f.request_kind) ? <div className="fld"><label>To</label><input type="date" value={f.to_date ?? f.from_date} min={f.from_date} onChange={e => setF({ ...f, to_date: e.target.value })} /></div> : <div />}
      {f.request_kind === 'half_day' && <div className="fld span2"><label>Session</label><div className="seg"><button className={f.half_day_session === 'first_half' ? 'on' : ''} onClick={() => setF({ ...f, half_day_session: 'first_half' })}>First half (before lunch)</button><button className={f.half_day_session === 'second_half' ? 'on' : ''} onClick={() => setF({ ...f, half_day_session: 'second_half' })}>Second half (after lunch)</button></div></div>}
      {isPerm && <div className="fld span2"><label>Duration</label><div className="seg">{[1, 2, 3].map(h => <button key={h} className={Number(f.hours) === h && !f.custom ? 'on' : ''} onClick={() => setF({ ...f, hours: h, custom: false, from_time: undefined, to_time: undefined })}>{h} h</button>)}<button className={f.custom ? 'on' : ''} onClick={() => setF({ ...f, custom: true, hours: undefined })}>Custom</button></div></div>}
      {isPerm && f.custom && <><div className="fld"><label>From</label><input type="time" value={f.from_time ?? ''} onChange={e => setF({ ...f, from_time: e.target.value })} /></div><div className="fld"><label>To</label><input type="time" value={f.to_time ?? ''} onChange={e => setF({ ...f, to_time: e.target.value })} /></div></>}
      <div className="fld span2"><label>Reason</label><textarea value={f.reason ?? ''} onChange={e => setF({ ...f, reason: e.target.value })} /></div>
      {!employeeId && <div className="fld span2"><label>Medical certificate / document {sel?.requires_attachment ? '(required)' : sel?.attachment_after_days != null ? `(required above ${Number(sel.attachment_after_days)} days)` : '(optional)'}</label><input type="file" accept="image/*,application/pdf" onChange={e => setF({ ...f, file: e.target.files?.[0] })} /></div>}
      {sel && sel.allow_emergency && sel.min_notice_days > 0 && <label className="check span2"><input type="checkbox" checked={!!f.is_emergency} onChange={e => setF({ ...f, is_emergency: e.target.checked })} /> This is an emergency (I have informed my reporting manager)</label>}
      {employeeId && <label className="check span2"><input type="checkbox" checked={!!f.direct_approve} onChange={e => setF({ ...f, direct_approve: e.target.checked })} /> Approve now as exceptional leave (HR authority, recorded in audit log)</label>}
      {f.direct_approve && <div className="fld span2"><label>Approval note (required)</label><input value={f.approve_comment ?? ''} onChange={e => setF({ ...f, approve_comment: e.target.value })} /></div>}
    </div>
    {needsNotice && !f.is_emergency && !employeeId && <div className="warn mt">{sel.name} should be applied at least {sel.min_notice_days} day(s) in advance{sel.allow_emergency ? ' – tick “emergency” if it is one.' : '.'}</div>}
    {f.request_kind === 'wfh' && <div className="note mt">Work From Home is not leave. After approval, punch in with “WFH”, stay available during working hours and submit the daily work report.</div>}
    <div className="note mt small">Leave is not approved until authorized. Holidays and weekly offs inside the dates are not counted.</div>
  </Modal>;
}

export function CompOffClaim({ onClose, onDone, employeeId }: { onClose: () => void; onDone: () => void; employeeId?: number }) {
  const toast = useToast(); const [f, setF] = useState<any>({ work_date: '' }); const [err, setErr] = useState<any>(null);
  const go = async () => { try { await post(employeeId ? '/comp-off' : '/me/comp-off', { ...f, days: f.days ? Number(f.days) : undefined, ...(employeeId ? { employee_id: employeeId } : {}) }); toast('Comp-off claim submitted for approval'); onDone(); } catch (e) { setErr(e); } };
  return <Modal title="Claim compensatory off" onClose={onClose} footer={<button className="btn primary" onClick={go} disabled={!f.work_date || !f.reason}>Submit claim</button>}>
    <ErrorBox e={err} />
    <div className="form">
      <div className="fld"><label>I worked on (weekly off / holiday)</label><input type="date" max={today()} value={f.work_date} onChange={e => setF({ ...f, work_date: e.target.value })} /></div>
      <div className="fld"><label>Claim</label><select value={f.days ?? ''} onChange={e => setF({ ...f, days: e.target.value })}><option value="">As per hours worked</option><option value="1">1 day</option><option value="0.5">½ day</option></select></div>
      <div className="fld span2"><label>Work done / who authorized it</label><textarea value={f.reason ?? ''} onChange={e => setF({ ...f, reason: e.target.value })} /></div>
    </div>
    <div className="note mt small">Attendance must be punched on that day. On approval the comp-off is credited and must be used before it expires. Work on a national / festival holiday is also paid at double wages through payroll.</div>
  </Modal>;
}

export function RequestRow({ l, onClick }: { l: any; onClick?: () => void }) {
  return <div className="kv" style={{ cursor: onClick ? 'pointer' : undefined }} onClick={onClick}>
    <span><b>{KIND_LABEL[l.request_kind] ?? l.request_kind}{l.type_name ? ` · ${l.type_name}` : ''}</b>{l.is_emergency && <Badge c="b-red">emergency</Badge>}
      <div className="small muted">{l.request_no} · {fmtDate(l.from_date)}{l.to_date !== l.from_date && ` → ${fmtDate(l.to_date)}`}{l.half_day_session ? ` · ${l.half_day_session.replace('_', ' ')}` : ''}{Number(l.days) ? ` · ${l.days} day(s)` : l.hours ? ` · ${l.hours} h` : ''}</div></span>
    <Badge s={l.status} />
  </div>;
}
