'use client';
import { useEffect, useRef, useState } from 'react';
import { getLang } from '@/lib/i18n';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, useLoad, useToast } from '@/components/ui';
import { get as apiGet, post, upload, fmtDate, today } from '@/lib/api';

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
  const preview = useLeavePreview(employeeId ? null : f);
  const isPerm = ['hourly', 'late_arrival', 'early_departure', 'short_break'].includes(f.request_kind);
  const notice = Math.round((Date.parse(f.from_date) - Date.parse(today())) / 86400000);
  const needsNotice = sel && sel.min_notice_days > 0 && notice < sel.min_notice_days;
  const submit = async () => {
    setErr(null); setBusy(true);
    try {
      let attachment_file_id; if (f.file) attachment_file_id = (await upload('/me/files?purpose=document', f.file)).id;
      const body = { ...f, file: undefined, custom: undefined, attachment_file_id, hours: f.hours ? Number(f.hours) : undefined, ...(employeeId ? { employee_id: employeeId } : {}) };
      const r = await post(employeeId ? '/leave-requests' : '/me/leave', body);
      if (employeeId) toast(r.status === 'approved' ? `${r.request_no} entered and approved` : `${r.request_no} submitted · ${r.workflow?.pending_approvers ?? 0} approver(s) notified`); onDone(r);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return <Modal title={employeeId ? 'Enter leave for employee' : 'Apply for leave'} onClose={onClose} size="lg" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.reason} onClick={submit}><I.Send size={14} />{f.direct_approve ? 'Save & approve' : 'Submit'}</button></>}>
    <ErrorBox e={err} />
    <div className="seg mb">{['full_day', 'half_day', 'wfh', 'hourly', 'late_arrival', 'early_departure'].map(k => <button key={k} className={f.request_kind === k ? 'on' : ''} onClick={() => setF({ ...f, request_kind: k })}>{KIND_LABEL[k]}</button>)}</div>
    {!employeeId && <QuickDates f={f} setF={setF} />}
    <div className="form">
      {!isPerm && f.request_kind !== 'wfh' && <div className="fld span2"><label>Leave type</label><select value={f.leave_type_id ?? ''} onChange={e => setF({ ...f, leave_type_id: Number(e.target.value) || undefined })}>
        <option value="">Select…</option>{opts.filter((b: any) => f.request_kind !== 'half_day' || b.allow_half_day).map((b: any) => <option key={b.leave_type_id ?? b.id} value={b.leave_type_id ?? b.id}>{b.name} {b.is_paid ? '' : '(unpaid – salary deducted)'}{b.available != null && b.deducts_balance ? ` · ${b.usable ?? b.available} available` : ''}</option>)}</select>
        {sel?.description && <div className="hint">{sel.description}</div>}</div>}
      <div className="fld"><label>{['full_day', 'wfh'].includes(f.request_kind) ? 'From' : 'Date'}</label><input type="date" value={f.from_date} onChange={e => setF({ ...f, from_date: e.target.value })} /></div>
      {['full_day', 'wfh'].includes(f.request_kind) ? <div className="fld"><label>To</label><input type="date" value={f.to_date ?? f.from_date} min={f.from_date} onChange={e => setF({ ...f, to_date: e.target.value })} /></div> : <div />}
      {f.request_kind === 'half_day' && <div className="fld span2"><label>Session</label><div className="seg"><button className={f.half_day_session === 'first_half' ? 'on' : ''} onClick={() => setF({ ...f, half_day_session: 'first_half' })}>First half (before lunch)</button><button className={f.half_day_session === 'second_half' ? 'on' : ''} onClick={() => setF({ ...f, half_day_session: 'second_half' })}>Second half (after lunch)</button></div></div>}
      {isPerm && <div className="fld span2"><label>Duration</label><div className="seg">{[1, 2, 3].map(h => <button key={h} className={Number(f.hours) === h && !f.custom ? 'on' : ''} onClick={() => setF({ ...f, hours: h, custom: false, from_time: undefined, to_time: undefined })}>{h} h</button>)}<button className={f.custom ? 'on' : ''} onClick={() => setF({ ...f, custom: true, hours: undefined })}>Custom</button></div></div>}
      {isPerm && f.custom && <><div className="fld"><label>From</label><input type="time" value={f.from_time ?? ''} onChange={e => setF({ ...f, from_time: e.target.value })} /></div><div className="fld"><label>To</label><input type="time" value={f.to_time ?? ''} onChange={e => setF({ ...f, to_time: e.target.value })} /></div></>}
      <div className="fld span2"><label>Reason</label>{!employeeId && <QuickReasons f={f} setF={setF} />}<textarea value={f.reason ?? ''} onChange={e => setF({ ...f, reason: e.target.value })} /></div>
      {!employeeId && <div className="fld span2"><label>Medical certificate / document {sel?.requires_attachment ? '(required)' : sel?.attachment_after_days != null ? `(required above ${Number(sel.attachment_after_days)} days)` : '(optional)'}</label><input type="file" accept="image/*,application/pdf" onChange={e => setF({ ...f, file: e.target.files?.[0] })} /></div>}
      {sel && sel.allow_emergency && sel.min_notice_days > 0 && <label className="check span2"><input type="checkbox" checked={!!f.is_emergency} onChange={e => setF({ ...f, is_emergency: e.target.checked })} /> This is an emergency (I have informed my reporting manager)</label>}
      {employeeId && <label className="check span2"><input type="checkbox" checked={!!f.direct_approve} onChange={e => setF({ ...f, direct_approve: e.target.checked })} /> Approve now as exceptional leave (HR authority, recorded in audit log)</label>}
      {f.direct_approve && <div className="fld span2"><label>Approval note (required)</label><input value={f.approve_comment ?? ''} onChange={e => setF({ ...f, approve_comment: e.target.value })} /></div>}
    </div>
    {needsNotice && !f.is_emergency && !employeeId && <div className="warn mt">{sel.name} should be applied at least {sel.min_notice_days} day(s) in advance{sel.allow_emergency ? ' – tick “emergency” if it is one.' : '.'}</div>}
    {f.request_kind === 'wfh' && <div className="note mt">Work From Home is not leave. After approval, punch in with “WFH”, stay available during working hours and submit the daily work report.</div>}
    {!employeeId ? <LeaveSummary {...preview} /> : <div className="note mt small">Leave is not approved until authorized. Holidays and weekly offs inside the dates are not counted.</div>}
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

// ------------------------------------------------------------------ easy apply + popups (employee)
const hi = () => getLang() === 'hi';
const addD = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const when = (r: any) => `${fmtDate(r.from_date)}${r.to_date && r.to_date !== r.from_date ? ' – ' + fmtDate(r.to_date) : ''}`;

/** Live check while the form is filled: working days, holidays not counted, balance left, who approves. */
export function useLeavePreview(f: any) {
  const [state, setState] = useState<{ prev: any; err: string | null }>({ prev: null, err: null }); const seq = useRef(0);
  const key = f ? JSON.stringify([f.request_kind, f.leave_type_id, f.from_date, f.to_date, f.half_day_session, f.hours, f.is_emergency]) : '';
  useEffect(() => {
    if (!f) return; const perm = ['hourly', 'late_arrival', 'early_departure', 'short_break'].includes(f.request_kind);
    if ((!perm && f.request_kind !== 'wfh' && f.request_kind !== 'emergency' && !f.leave_type_id) || (perm && !f.hours && !(f.from_time && f.to_time)) || (f.request_kind === 'half_day' && !f.half_day_session)) { setState({ prev: null, err: null }); return; }
    const my = ++seq.current;
    const t = setTimeout(async () => {
      try { const p = await post('/me/leave/preview', { request_kind: f.request_kind, leave_type_id: f.leave_type_id, from_date: f.from_date, to_date: f.to_date, half_day_session: f.half_day_session, hours: f.hours ? Number(f.hours) : undefined, from_time: f.from_time, to_time: f.to_time, is_emergency: f.is_emergency || undefined });
        if (my === seq.current) setState({ prev: p, err: null }); }
      catch (e: any) { if (my === seq.current) setState({ prev: null, err: e.message }); }
    }, 350);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
export function LeaveSummary({ prev, err }: { prev: any; err: string | null }) {
  if (err) return <div className="warn mt" style={{ borderColor: 'var(--c-danger)' }}><I.Info size={14} /> {err}</div>;
  if (!prev) return null;
  return <div className="note mt" style={{ background: 'rgba(18,161,80,.08)', borderColor: 'rgba(18,161,80,.35)' }}>
    <b style={{ fontSize: 15 }}><I.CheckCircle2 size={15} color="#12a150" /> {prev.leave_type ? `${prev.days} day(s) · ${prev.leave_type.name}` : `${prev.working_dates?.length ?? 0} day(s) work from home`}</b>
    {prev.excluded?.length > 0 && <div className="small">Not counted: {prev.excluded.map((x: any) => `${fmtDate(x.date)} (${x.why})`).join(', ')}</div>}
    {prev.balance_after != null && <div className="small"><b style={{ color: prev.balance_after < 0 ? 'var(--c-danger)' : undefined }}>Balance left after this: {prev.balance_after}</b></div>}
    {prev.is_paid === false && <div className="small" style={{ color: 'var(--c-danger)' }}>Unpaid leave – salary for these days will be deducted</div>}
    {prev.needs_document && <div className="small" style={{ color: 'var(--c-danger)' }}>Medical certificate / document required</div>}
    {prev.approvers?.length > 0 && <div className="small">Goes for approval to: {prev.approvers.map((a: any) => a.names.join(' / ')).join('  →  ')}</div>}
  </div>;
}
const REASONS_EN = ['Not feeling well', 'Doctor visit', 'Family function', 'Personal work', 'Going to native place', 'Emergency at home'];
const REASONS_HI = ['तबीयत ठीक नहीं', 'डॉक्टर के पास', 'पारिवारिक कार्यक्रम', 'निजी काम', 'गाँव जाना है', 'घर पर इमरजेंसी'];
export function QuickDates({ f, setF }: { f: any; setF: (f: any) => void }) {
  const t = today(), tm = addD(t, 1);
  return <div className="row wrap mb" style={{ gap: 6 }}>{[[t, 'Today'], [tm, 'Tomorrow']].map(([d, l]) => <button key={l} type="button" className={`btn sm ${f.from_date === d && (f.to_date ?? d) === d ? 'primary' : ''}`} onClick={() => setF({ ...f, from_date: d, to_date: d })}>{l}</button>)}</div>;
}
export function QuickReasons({ f, setF }: { f: any; setF: (f: any) => void }) {
  return <div className="row wrap" style={{ gap: 6, marginBottom: 6 }}>{(hi() ? REASONS_HI : REASONS_EN).map(r => <button key={r} type="button" className={`btn sm ${f.reason === r ? 'primary' : ''}`} onClick={() => setF({ ...f, reason: r })}>{r}</button>)}</div>;
}

function Pop({ colors, emoji, title, lines, button, onClose }: { colors: [string, string]; emoji: string; title: string; lines: (string | false | null | undefined)[]; button: string; onClose: () => void }) {
  return <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 9999, display: 'grid', placeItems: 'center', padding: 20 }} onClick={e => e.target === e.currentTarget && onClose()}>
    <div style={{ width: 'min(380px, 100%)', borderRadius: 24, padding: '26px 22px 18px', textAlign: 'center', color: '#fff', background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]})`, boxShadow: '0 20px 60px rgba(0,0,0,.35)', animation: 'sdiPop .35s ease-out' }}>
      <style>{'@keyframes sdiPop{from{transform:scale(.7);opacity:0}to{transform:scale(1);opacity:1}}'}</style>
      <div style={{ fontSize: 44 }}>{emoji}</div>
      <div style={{ fontSize: 22, fontWeight: 800, margin: '8px 0 10px', whiteSpace: 'pre-line', lineHeight: 1.25 }}>{title}</div>
      {lines.filter(Boolean).map((t, i) => <div key={i} style={{ fontSize: 14.5, lineHeight: 1.4, marginBottom: 4 }}>{t}</div>)}
      <button className="btn" style={{ marginTop: 14, background: '#fff', color: colors[1], fontWeight: 700, border: 0 }} onClick={onClose}>{button}</button>
    </div></div>;
}
/** "Request sent" popup right after applying. */
export function LeaveSentPopup({ r, onClose }: { r: any; onClose: () => void }) {
  const first = (r.approvers ?? []).filter((a: any) => a.status === 'pending').map((a: any) => a.name);
  const H = hi();
  return <Pop colors={['#2563eb', '#1e3a8a']} emoji="📨 ✅" title={H ? 'आवेदन भेज दिया गया!' : 'Request sent!'} button="OK 👍" onClose={onClose} lines={[r.request_no,
    `${KIND_LABEL[r.request_kind] ?? ''} · ${when(r)}${Number(r.days) > 0 ? ` · ${r.days} ${H ? 'दिन' : 'day(s)'}` : ''}`,
    first.length > 0 && `${H ? 'मंज़ूरी के लिए भेजा गया' : 'Sent for approval to'}: ${first.join(', ')}`,
    r.status === 'approved' ? (H ? 'मंज़ूर हो चुका है।' : 'Already approved.') : (H ? 'मंज़ूर होते ही आपको यहीं सूचना मिलेगी।' : 'You will see a message here as soon as it is approved.')]} />;
}
/** Shows "Congratulations, leave approved" / "not approved" once, checked on open, on focus and every minute. */
export function LeaveNewsWatcher({ onChange }: { onChange?: () => void }) {
  const [queue, setQueue] = useState<any[]>([]); const busy = useRef(false);
  const check = async () => {
    if (busy.current || queue.length) return; busy.current = true;
    try {
      const u = await apiGet('/me/leave/updates'); const items = [...(u.leave ?? []).map((l: any) => ({ ...l, _k: 'leave' })), ...(u.comp_off ?? []).map((x: any) => ({ ...x, _k: 'co' }))];
      if (items.length) { setQueue(items); onChange?.(); }
    } catch { /* not an employee / offline */ } finally { busy.current = false; }
  };
  useEffect(() => { const t0 = setTimeout(check, 1500); const iv = setInterval(check, 60000); const f = () => check(); window.addEventListener('focus', f);
    return () => { clearTimeout(t0); clearInterval(iv); window.removeEventListener('focus', f); }; }, [queue.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!queue.length) return null;
  const x = queue[0]; const H = hi();
  const next = async () => { const rest = queue.slice(1); if (!rest.length) await post('/me/leave/updates/seen', { leave_ids: queue.filter(q => q._k === 'leave').map(q => q.id), comp_off_ids: queue.filter(q => q._k === 'co').map(q => q.id) }).catch(() => {}); setQueue(rest); };
  if (x._k === 'co') return <Pop colors={x.status === 'approved' ? ['#7c3aed', '#4c1d95'] : ['#475569', '#1e293b']} emoji={x.status === 'approved' ? '🎉 🗓️' : 'ℹ️'} button="OK" onClose={next}
    title={x.status === 'approved' ? (H ? 'कॉम्प-ऑफ मंज़ूर!' : 'Comp-off approved!') : (H ? 'कॉम्प-ऑफ मंज़ूर नहीं' : 'Comp-off not approved')}
    lines={[`${H ? 'काम का दिन' : 'For work on'} ${fmtDate(x.work_date)} · ${x.days} ${H ? 'दिन' : 'day'}`, x.status === 'approved' && x.expires_on && `${H ? 'इस तारीख से पहले लें' : 'Use it before'} ${fmtDate(x.expires_on)}`, x.status !== 'approved' && x.decision_comment]} />;
  const what = x.request_kind === 'wfh' ? (H ? 'घर से काम' : 'Work from home') : (x.type_name ?? KIND_LABEL[x.request_kind]);
  return x.status === 'approved'
    ? <Pop colors={['#12a150', '#065f46']} emoji="🎉 ✅ 🎉" button={H ? 'धन्यवाद 🙏' : 'Thank you 🙏'} onClose={next} title={H ? 'बधाई हो!\nआपकी छुट्टी मंज़ूर हो गई' : 'Congratulations!\nYour leave is approved'}
        lines={[`${what} · ${when(x)}${Number(x.days) > 0 ? ` · ${x.days} ${H ? 'दिन' : 'day(s)'}` : ''}`, `${x.request_no ?? ''}${x.decided_by ? ` · ${H ? 'मंज़ूर किया' : 'approved by'} ${x.decided_by}` : ''}`, H ? 'छुट्टी का आनंद लें 🙏' : 'Enjoy your time off 🙏']} />
    : <Pop colors={['#475569', '#1e293b']} emoji="ℹ️" button="OK" onClose={next} title={H ? 'छुट्टी का आवेदन मंज़ूर नहीं हुआ' : 'Leave request not approved'}
        lines={[`${what} · ${when(x)}`, x.request_no, x.decision_comment && `${H ? 'कारण' : 'Reason'}: ${x.decision_comment}`, H ? 'कृपया अपने मैनेजर से बात करें या दूसरी तारीख के लिए आवेदन करें।' : 'Please talk to your manager or apply for other dates.']} />;
}
