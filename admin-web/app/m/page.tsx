'use client';
/** Employee self-service app (mobile web / PWA preview). The Flutter Android app calls exactly the same /api/me/* endpoints. */
import { useEffect, useRef, useState } from 'react';
import * as I from 'lucide-react';
import { AppProvider, useApp } from '@/lib/ctx';
import { ToastProvider, useToast, Badge, useLoad, ErrorBox } from '@/components/ui';
import { AttendanceCalendar } from '@/components/Calendar';
import { MyInsuranceWeb } from '@/components/InsuranceSelf';
import { LeaveNewsWatcher, LeaveSentPopup, LeaveSummary, QuickDates, QuickReasons, useLeavePreview } from '@/components/Leave';
import { get, post, patch, upload, download, setToken, inr, fmtDate, fmtTime, fmtDT, hm, thisPeriod, today, fileUrl, apiBase } from '@/lib/api';

type Tab = 'home' | 'attendance' | 'requests' | 'money' | 'more';
const KIND: [string, string][] = [['full_day', 'Full day'], ['half_day', 'Half day'], ['hourly', 'Hourly'], ['emergency', 'Emergency'], ['late_arrival', 'Late coming'], ['early_departure', 'Early going'], ['short_break', 'Short break'], ['wfh', 'WFH']];

function Sheet({ title, onClose, children }: any) { return <div className="m-sheet" onClick={e => e.target === e.currentTarget && onClose()}><div><div className="row mb"><h2>{title}</h2><button className="iconbtn right" onClick={onClose}><I.X size={16} /></button></div>{children}</div></div>; }

function useSound() {
  const audio = useRef<any>(null); const map = useRef<any>({});
  useEffect(() => { get('/me/audio').then(a => { for (const e of a.events) { const c = a.library.find((l: any) => l.id === e.clip_id); if (c && !e.muted) map.current[e.event_key] = c.file_id; } }).catch(() => {}); }, []);
  return (ev: string) => { const f = map.current[ev]; if (!f) return; try { audio.current?.pause(); audio.current = new Audio(fileUrl(f)); audio.current.play().catch(() => {}); } catch { /* OS / browser may block */ } };
}
function locate(): Promise<GeolocationPosition | null> { return new Promise(r => { if (!navigator.geolocation) return r(null); navigator.geolocation.getCurrentPosition(p => r(p), () => r(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }); }); }

function Home({ go }: { go: (t: Tab, s?: string) => void }) {
  const { me, branding, reload } = useApp(); const toast = useToast(); const play = useSound();
  const t = useLoad<any>('/me/attendance/today'); const ann = useLoad<any[]>('/me/announcements'); const notes = useLoad<any[]>('/me/notifications'); const rem = useLoad<any>('/me/reminders/today');
  const [busy, setBusy] = useState(false); const [now, setNow] = useState(new Date());
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(i); }, []);
  // background-style tracking while on duty (in the Android app this runs as a foreground service with a persistent notification)
  useEffect(() => { if (!t.data?.gps?.session_active) return; const send = async () => { const p = await locate(); if (p) post('/me/gps/points', { points: [{ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy_m: p.coords.accuracy, recorded_at: new Date().toISOString() }] }).catch(() => {}); }; const i = setInterval(send, 120000); return () => clearInterval(i); }, [t.data?.gps?.session_active]);
  const a = t.data?.attendance; const inDone = !!a?.punch_in_at, outDone = !!a?.punch_out_at; const consent = t.data?.gps?.consent;
  const punch = async () => {
    setBusy(true);
    try {
      const p = consent ? await locate() : null; const body: any = p ? { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy_m: Math.round(p.coords.accuracy) } : {};
      if (!inDone) { const r = await post('/me/attendance/punch-in', { ...body, duty_type: 'site', device_info: navigator.userAgent.slice(0, 120) }); play(r.sound_event); setTimeout(() => play('attendance_success'), 1300); toast(`Punched in ${fmtTime(r.punch_in_at)}${r.geofence ? (r.geofence.within ? ' · inside site ✓' : ` · ${r.geofence.distance_m} m from site`) : ''}`); }
      else { const r = await post('/me/attendance/punch-out', body); play('checkout_thanks'); toast(`Punched out · worked ${hm(r.worked_minutes)} · tracking ${r.tracking}`); }
      t.reload(); rem.reload();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  const hr = Number(new Date(now.getTime() + 330 * 60000).toISOString().slice(11, 13)); const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const e = me?.employee; const unread = (notes.data ?? []).filter(n => !n.is_read).length;
  const tiles: [any, string, Tab, string?][] = [[I.Plane, 'Apply leave', 'requests', 'full_day'], [I.Timer, 'Permission', 'requests', 'hourly'], [I.Siren, 'Emergency', 'requests', 'emergency'], [I.Receipt, 'Add expense', 'money', 'new'], [I.FileText, 'Payslips', 'money', 'payslips'], [I.Laptop, 'My assets', 'more', 'assets'], [I.NotebookPen, 'Work log', 'more', 'worklog'], [I.Music, 'Sounds', 'more', 'sounds']];
  return <>
    <div className="m-head">
      <div className="row"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" /><div><b style={{ fontSize: 13, letterSpacing: '.04em' }}>{(branding?.company_name ?? '').toUpperCase()}</b><div style={{ fontSize: 9, letterSpacing: '.14em', opacity: .7 }}>{branding?.tagline}</div></div>
        <button className="iconbtn right" style={{ background: 'rgba(255,255,255,.12)', borderColor: 'transparent', color: '#fff' }} onClick={() => go('more', 'notifications')}><I.Bell size={16} />{unread > 0 && <span className="dot" />}</button></div>
      <div style={{ marginTop: 18, opacity: .8, fontSize: 13 }}>{greet},</div>
      <div style={{ fontSize: 21, fontWeight: 700 }}>{e?.first_name} {e?.last_name}</div>
      <div style={{ fontSize: 12, opacity: .75, marginTop: 2 }}>{e?.employee_code} · {e?.designation} · {e?.site}</div>
    </div>
    <div className="m-body">
      <div className="m-card">
        <div className="row"><div><div className="small muted">{new Date(now.getTime()).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}</div><b style={{ fontSize: 26 }}>{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</b></div>
          <div className="right" style={{ textAlign: 'right' }}><div className="small muted">Shift</div><b className="small">{t.data?.shift?.start ? `${t.data.shift.start.slice(0, 5)} – ${t.data.shift.end.slice(0, 5)}` : 'Not assigned'}</b></div></div>
        <div className="row" style={{ margin: '14px 0', gap: 8 }}>
          <div className="card" style={{ flex: 1, padding: 10, boxShadow: 'none' }}><div className="small muted">Punch in</div><b>{fmtTime(a?.punch_in_at)}</b>{a?.in_within_geofence != null && <div className="small" style={{ color: a.in_within_geofence ? 'var(--c-success)' : 'var(--c-danger)' }}>{a.in_within_geofence ? '● inside site' : '● outside site'}</div>}</div>
          <div className="card" style={{ flex: 1, padding: 10, boxShadow: 'none' }}><div className="small muted">Punch out</div><b>{fmtTime(a?.punch_out_at)}</b>{a?.worked_minutes != null && <div className="small muted">{hm(a.worked_minutes)} worked</div>}</div>
        </div>
        {outDone ? <div className="note" style={{ textAlign: 'center' }}>✓ Attendance complete for today. Thank you!</div> : <button className={`m-punch ${inDone ? 'out' : ''}`} disabled={busy} onClick={punch}>{busy ? 'Getting location…' : inDone ? 'PUNCH OUT' : 'PUNCH IN'}</button>}
        <div className="row mt" style={{ fontSize: 12 }}>
          <I.MapPin size={14} style={{ color: consent ? 'var(--c-success)' : 'var(--c-text-muted)' }} />
          {consent ? <span>Location tracking: <b>{t.data?.gps?.session_active ? 'active (work session)' : 'off duty'}</b>{t.data?.gps?.last_update && <span className="muted"> · {fmtTime(t.data.gps.last_update)}{t.data.gps.accuracy_m ? ` · ±${Math.round(t.data.gps.accuracy_m)} m` : ''}</span>}</span>
            : <span className="muted">Location consent not given · <a onClick={async () => { await post('/me/gps-consent', { granted: true }); t.reload(); reload(); }} style={{ cursor: 'pointer' }}>Allow during work hours</a></span>}
        </div>
      </div>
      <div className="m-card"><div className="m-tiles">{tiles.map(([Ico, l, tab, s]) => <button key={l} className="m-tile" onClick={() => go(tab, s)}><span className="i"><Ico size={22} /></span>{l}</button>)}</div></div>
      {rem.data?.plan?.length > 0 && <div className="m-card"><div className="row mb"><I.AlarmClock size={16} style={{ color: 'var(--c-primary)' }} /><b>Today’s reminders</b><span className="small muted right">from your shift</span></div>
        {rem.data.plan.slice(0, 4).map((p: any, i: number) => <div key={i} className="kv"><span className="small">{p.event_key.replace(/_/g, ' ')}</span><span className="small">{fmtTime(p.scheduled_for)} {p.status === 'skipped' ? <Badge c="plain">{p.skip_reason.replace(/_/g, ' ')}</Badge> : <Badge c="b-blue">scheduled</Badge>}</span></div>)}</div>}
      {(ann.data ?? []).slice(0, 2).map(x => <div key={x.id} className="m-card"><div className="row"><I.Megaphone size={16} style={{ color: 'var(--c-primary)' }} /><b>{x.title}</b><span className="small muted right">{fmtDate(x.publish_at)}</span></div><div className="small muted" style={{ marginTop: 6, lineHeight: 1.5 }}>{x.body}</div></div>)}
    </div>
  </>;
}

function Attendance() {
  const toast = useToast(); const [p, setP] = useState(thisPeriod()); const cal = useLoad<any>(`/me/attendance?period=${p}`, [p]); const corr = useLoad<any[]>('/me/attendance/corrections');
  const [sheet, setSheet] = useState<any>(null); const [err, setErr] = useState<any>(null);
  return <div className="m-body" style={{ marginTop: 12 }}>
    <div className="m-card"><div className="row mb"><h2>My attendance</h2><input type="month" className="btn sm right" value={p} onChange={e => setP(e.target.value)} /></div><AttendanceCalendar data={cal.data} /></div>
    <div className="m-card"><div className="row mb"><b>Correction requests</b><button className="btn sm primary right" onClick={() => setSheet({ work_date: today() })}>Request</button></div>
      <div className="m-list">{(corr.data ?? []).map(c => <div key={c.id}><div style={{ flex: 1 }}><b className="small">{fmtDate(c.work_date)}</b><div className="small muted">{c.requested_in?.slice(0, 5) ?? '—'} → {c.requested_out?.slice(0, 5) ?? '—'} · {c.reason}</div></div><Badge s={c.status} /></div>)}{!corr.data?.length && <div className="small muted">No requests</div>}</div></div>
    {sheet && <Sheet title="Missed punch correction" onClose={() => setSheet(null)}><ErrorBox e={err} /><div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
      <div className="fld full"><label>Date</label><input type="date" value={sheet.work_date} onChange={e => setSheet({ ...sheet, work_date: e.target.value })} /></div>
      <div className="fld"><label>Correct in</label><input type="time" value={sheet.requested_in ?? ''} onChange={e => setSheet({ ...sheet, requested_in: e.target.value })} /></div><div className="fld"><label>Correct out</label><input type="time" value={sheet.requested_out ?? ''} onChange={e => setSheet({ ...sheet, requested_out: e.target.value })} /></div>
      <div className="fld full"><label>Reason</label><textarea value={sheet.reason ?? ''} onChange={e => setSheet({ ...sheet, reason: e.target.value })} /></div></div>
      <button className="m-punch mt" onClick={async () => { try { await post('/me/attendance/corrections', sheet); toast('Sent to your manager'); setSheet(null); corr.reload(); } catch (e) { setErr(e); } }}>Submit</button></Sheet>}
  </div>;
}

function Requests({ start }: { start?: string }) {
  const toast = useToast(); const bal = useLoad<any[]>('/me/leave/balances'); const list = useLoad<any[]>('/me/leave');
  const [f, setF] = useState<any>(start ? { request_kind: start, from_date: today() } : null); const [co, setCo] = useState<any>(null); const [err, setErr] = useState<any>(null); const [trail, setTrail] = useState<any>(null); const [sent, setSent] = useState<any>(null);
  const preview = useLeavePreview(f);
  const isPerm = f && ['hourly', 'late_arrival', 'early_departure', 'short_break'].includes(f.request_kind);
  const submit = async () => { setErr(null); try { let attachment_file_id; if (f.file) attachment_file_id = (await upload('/me/files?purpose=document', f.file)).id; const r = await post('/me/leave', { ...f, file: undefined, custom: undefined, attachment_file_id, hours: f.hours ? Number(f.hours) : undefined }); setSent(r); setF(null); list.reload(); bal.reload(); } catch (e) { setErr(e); } };
  return <div className="m-body" style={{ marginTop: 12 }}>
    <div className="m-card"><div className="row mb"><h2>Leave balance</h2><button className="btn sm right" onClick={() => setCo({ work_date: '' })}><I.CalendarPlus size={13} />Comp-off</button><button className="btn sm primary" onClick={() => setF({ request_kind: 'full_day', from_date: today() })}><I.Plus size={13} />Apply</button></div>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>{(bal.data ?? []).filter(b => b.deducts_balance && (b.allocated > 0 || b.available > 0 || ['CL', 'SL', 'EL', 'CO'].includes(b.code))).map(b => <div key={b.code} className="card" style={{ padding: 10, boxShadow: 'none' }}><div className="small muted">{b.name}</div><b style={{ fontSize: 20 }}>{b.available}</b><span className="small muted"> / {b.allocated}</span>{b.pending > 0 && <div className="small" style={{ color: 'var(--c-warning)' }}>{b.pending} pending</div>}</div>)}</div></div>
    <div className="m-card"><b>My requests</b><div className="m-list mt">{(list.data ?? []).map(l => <div key={l.id} onClick={async () => setTrail({ l, t: await get(`/me/leave/${l.id}/trail`) })} style={{ cursor: 'pointer' }}>
      <div className="stat" style={{ padding: 0 }}><div className="ic" style={{ background: 'var(--tint)', color: 'var(--c-primary)', width: 36, height: 36 }}>{l.request_kind === 'emergency' ? <I.Siren size={16} /> : l.hours ? <I.Timer size={16} /> : <I.Plane size={16} />}</div></div>
      <div style={{ flex: 1 }}><b className="small">{KIND.find(k => k[0] === l.request_kind)?.[1]}{l.type_name ? ` · ${l.type_name}` : ''}{l.is_emergency ? ' · 🚨' : ''}</b><div className="small muted">{l.request_no ? `${l.request_no} · ` : ''}{fmtDate(l.from_date)}{l.to_date !== l.from_date && ` – ${fmtDate(l.to_date)}`}{l.hours ? ` · ${l.hours} h` : l.days ? ` · ${l.days} day(s)` : ''}</div></div><Badge s={l.status} /></div>)}{!list.data?.length && <div className="small muted">No requests yet</div>}</div></div>
    {f && <Sheet title="New request" onClose={() => setF(null)}><ErrorBox e={err} />
      <div className="seg mb">{KIND.map(([k, l]) => <button key={k} className={f.request_kind === k ? 'on' : ''} onClick={() => setF({ ...f, request_kind: k })}>{l}</button>)}</div>
      <QuickDates f={f} setF={setF} />
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        {!isPerm && f.request_kind !== 'wfh' && <div className="fld full"><label>Leave type</label><select value={f.leave_type_id ?? ''} onChange={e => setF({ ...f, leave_type_id: Number(e.target.value) || undefined })}><option value="">{f.request_kind === 'emergency' ? 'Emergency Leave (default)' : 'Select…'}</option>{(bal.data ?? []).filter(b => b.code !== 'PERM' && (f.request_kind !== 'half_day' || b.allow_half_day)).map(b => <option key={b.leave_type_id} value={b.leave_type_id}>{b.name} {b.is_paid ? '(paid)' : '(unpaid)'} · {b.allocated ? `${b.available} left` : 'no balance limit'}</option>)}</select></div>}
        <div className={`fld ${f.request_kind === 'full_day' || f.request_kind === 'wfh' ? '' : 'full'}`}><label>{f.request_kind === 'full_day' || f.request_kind === 'wfh' ? 'From' : 'Date'}</label><input type="date" value={f.from_date} onChange={e => setF({ ...f, from_date: e.target.value })} /></div>
        {(f.request_kind === 'full_day' || f.request_kind === 'wfh') && <div className="fld"><label>To</label><input type="date" value={f.to_date ?? f.from_date} onChange={e => setF({ ...f, to_date: e.target.value })} /></div>}
        {(f.request_kind === 'half_day' || f.request_kind === 'emergency') && <div className="fld full"><label>Session</label><div className="seg">{[['', 'Full day'], ['first_half', 'First half'], ['second_half', 'Second half']].filter(x => f.request_kind === 'emergency' || x[0]).map(([k, l]) => <button key={k} className={(f.half_day_session ?? '') === k ? 'on' : ''} onClick={() => setF({ ...f, half_day_session: k || undefined })}>{l}</button>)}</div></div>}
        {isPerm && <div className="fld full"><label>Duration</label><div className="seg">{[1, 2, 3].map(h => <button key={h} className={Number(f.hours) === h ? 'on' : ''} onClick={() => setF({ ...f, hours: h, from_time: undefined, to_time: undefined })}>{h} hour{h > 1 ? 's' : ''}</button>)}<button className={f.custom ? 'on' : ''} onClick={() => setF({ ...f, custom: true, hours: undefined })}>Custom</button></div></div>}
        {isPerm && f.custom && <><div className="fld"><label>From</label><input type="time" value={f.from_time ?? ''} onChange={e => setF({ ...f, from_time: e.target.value })} /></div><div className="fld"><label>To</label><input type="time" value={f.to_time ?? ''} onChange={e => setF({ ...f, to_time: e.target.value })} /></div></>}
        {(() => { const t = (bal.data ?? []).find(b => b.leave_type_id === f.leave_type_id); const notice = Math.round((Date.parse(f.from_date) - Date.parse(today())) / 86400000);
          return t && t.min_notice_days > 0 ? <div className="fld full">{t.allow_emergency && <label className="check"><input type="checkbox" checked={!!f.is_emergency} onChange={e => setF({ ...f, is_emergency: e.target.checked })} /> Emergency (I have informed my reporting manager)</label>}
            {notice < t.min_notice_days && !f.is_emergency && <div className="small" style={{ color: 'var(--c-warning)' }}>{t.name} should be applied {t.min_notice_days} day(s) in advance.</div>}</div> : null; })()}
        {f.request_kind === 'wfh' && <div className="small muted full">WFH needs approval first; then punch in with WFH and submit the daily work report.</div>}
        <div className="fld full"><label>Reason</label><QuickReasons f={f} setF={setF} /><textarea value={f.reason ?? ''} onChange={e => setF({ ...f, reason: e.target.value })} /></div>
        <div className="full"><LeaveSummary {...preview} /></div>
        <div className="fld full"><label>Attachment (optional)</label><input type="file" accept="image/*,application/pdf" onChange={e => setF({ ...f, file: e.target.files?.[0] })} /></div></div>
      <div className="note mt small">Your request goes to the approvers configured by HR (e.g. reporting manager → HR). You’ll get a notification with the decision.</div>
      <button className="m-punch mt" onClick={submit}>Submit request</button></Sheet>}
    {sent && <LeaveSentPopup r={sent} onClose={() => setSent(null)} />}
    {co && <Sheet title="Claim comp-off" onClose={() => setCo(null)}><ErrorBox e={err} />
      <div className="small muted mb">For approved work on your weekly off or a holiday (attendance must be punched that day).</div>
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}><div className="fld"><label>Day worked</label><input type="date" max={today()} value={co.work_date} onChange={e => setCo({ ...co, work_date: e.target.value })} /></div>
        <div className="fld"><label>Claim</label><select value={co.days ?? ''} onChange={e => setCo({ ...co, days: e.target.value })}><option value="">As per hours</option><option value="1">1 day</option><option value="0.5">½ day</option></select></div>
        <div className="fld full"><label>Work done / who asked</label><textarea value={co.reason ?? ''} onChange={e => setCo({ ...co, reason: e.target.value })} /></div></div>
      <button className="m-punch mt" disabled={!co.work_date || !co.reason} onClick={async () => { setErr(null); try { await post('/me/comp-off', { work_date: co.work_date, reason: co.reason, days: co.days ? Number(co.days) : undefined }); toast('Comp-off claim sent for approval'); setCo(null); bal.reload(); } catch (e) { setErr(e); } }}>Submit claim</button></Sheet>}
    {trail && <Sheet title="Approval status" onClose={() => setTrail(null)}><p className="small muted">{trail.l.reason}</p>{trail.t.map((s: any) => <div key={s.id} className="kv"><span className="small"><b>Level {s.step_index + 1}: {s.approver_kind.replace('_', ' ')}</b>{s.comment && <div className="muted">“{s.comment}”</div>}</span><Badge s={s.status} /></div>)}
      {(trail.l.status === 'pending' || (trail.l.status === 'approved' && trail.l.from_date > today())) && <button className="btn danger mt" onClick={async () => { await post(`/me/leave/${trail.l.id}/cancel`, { reason: 'Cancelled by employee' }); setTrail(null); list.reload(); bal.reload(); }}>Cancel request</button>}</Sheet>}
  </div>;
}

function Money({ start }: { start?: string }) {
  const toast = useToast(); const [seg, setSeg] = useState(start === 'payslips' ? 'payslips' : start === 'allowances' ? 'allowances' : 'expenses');
  const sum = useLoad<any>('/me/expenses/summary'); const list = useLoad<any[]>('/me/expenses'); const slips = useLoad<any[]>('/me/payslips'); const alw = useLoad<any[]>('/me/allowances');
  const cats = useLoad<any[]>('/m/expense_categories'); const projects = useLoad<any[]>('/m/projects'); const sites = useLoad<any[]>('/m/sites');
  const [f, setF] = useState<any>(start === 'new' ? { expense_date: today(), files: [] } : null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const save = async (submit: boolean) => { setErr(null); setBusy(true); try { const ids = []; for (const file of f.files) ids.push((await upload('/me/files?purpose=receipt', file)).id); await post('/me/expenses', { ...f, files: undefined, submitted_amount: Number(f.submitted_amount), attachment_file_ids: ids, submit }); toast(submit ? 'Claim submitted for approval' : 'Draft saved'); setF(null); list.reload(); sum.reload(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <div className="m-body" style={{ marginTop: 12 }}>
    <div className="seg"><button className={seg === 'expenses' ? 'on' : ''} onClick={() => setSeg('expenses')}>Expenses</button><button className={seg === 'payslips' ? 'on' : ''} onClick={() => setSeg('payslips')}>Payslips</button><button className={seg === 'allowances' ? 'on' : ''} onClick={() => setSeg('allowances')}>Allowances</button></div>
    {seg === 'expenses' && <>
      <div className="m-card"><div className="row mb"><h2>Reimbursements</h2><button className="btn sm primary right" onClick={() => setF({ expense_date: today(), files: [] })}><I.Camera size={13} />New claim</button></div>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>{[['Submitted', sum.data?.submitted], ['Approved', sum.data?.approved], ['Paid to you', sum.data?.paid], ['Awaiting payment', sum.data?.payable]].map(([l, v]) => <div key={l} className="card" style={{ padding: 10, boxShadow: 'none' }}><div className="small muted">{l}</div><b style={{ fontSize: 17 }}>{inr(v ?? 0)}</b></div>)}</div></div>
      <div className="m-card"><div className="m-list">{(list.data ?? []).map(x => <div key={x.id}><div className="stat" style={{ padding: 0 }}><div className="ic" style={{ background: 'var(--tint)', color: 'var(--c-primary)', width: 36, height: 36 }}>{x.category === 'Petrol' || x.category === 'Diesel' ? <I.Fuel size={16} /> : x.category === 'Food' ? <I.Utensils size={16} /> : <I.Receipt size={16} />}</div></div>
        <div style={{ flex: 1, minWidth: 0 }}><b className="small">{x.purpose}</b><div className="small muted">{x.claim_no} · {fmtDate(x.expense_date)} · {x.attachments} bill(s)</div>{x.review_comment && x.status === 'info_requested' && <div className="small" style={{ color: 'var(--c-warning)' }}>{x.review_comment}</div>}</div>
        <div style={{ textAlign: 'right' }}><b className="small">{inr(x.submitted_amount)}</b>{x.approved_amount != null && x.approved_amount !== x.submitted_amount && <div className="small muted">approved {inr(x.approved_amount)}</div>}<div><Badge s={x.status} /></div>{x.status === 'draft' && <button className="btn sm mt" onClick={async () => { try { await post(`/me/expenses/${x.id}/submit`); list.reload(); } catch (e: any) { toast(e.message, true); } }}>Submit</button>}</div></div>)}{!list.data?.length && <div className="small muted">No claims yet</div>}</div></div></>}
    {seg === 'payslips' && <div className="m-card"><h2 className="mb">Salary slips</h2><div className="m-list">{(slips.data ?? []).map(s => <div key={s.id}><div className="stat" style={{ padding: 0 }}><div className="ic" style={{ background: 'color-mix(in srgb, var(--c-success) 12%, transparent)', color: 'var(--c-success)', width: 40, height: 40 }}><I.FileText size={18} /></div></div>
      <div style={{ flex: 1 }}><b>{new Date(s.period + '-01').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</b><div className="small muted">Gross {inr(s.gross)} · Deductions {inr(s.total_deductions)}</div><b style={{ color: 'var(--c-success)' }}>Net {inr(s.net)}</b></div>
      <button className="btn sm" onClick={() => download(`/payslips/${s.id}.pdf`)}><I.Download size={13} />PDF</button></div>)}{!slips.data?.length && <div className="small muted">Payslips appear here once payroll is finalized.</div>}</div></div>}
    {seg === 'allowances' && <div className="m-card"><h2 className="mb">My allowances & benefits</h2><div className="m-list">{(alw.data ?? []).map(a => <div key={a.id}><div style={{ flex: 1 }}><b className="small">{a.name}</b><div className="small muted">{a.calc_method.replace(/_/g, ' ')} · from {fmtDate(a.effective_from)}{a.monthly_limit ? ` · limit ${inr(a.monthly_limit)}/month` : ''}</div>{['per_km', 'per_trip'].includes(a.calc_method) && <div className="small">This month: {a.used_this_month} {a.calc_method === 'per_km' ? 'km' : 'trips'}</div>}</div><b>{inr(a.amount)}<span className="small muted">{a.calc_method === 'per_km' ? '/km' : a.calc_method === 'per_day' ? '/day' : a.calc_method === 'per_trip' ? '/trip' : '/mo'}</span></b></div>)}{!alw.data?.length && <div className="small muted">No allowances assigned</div>}</div></div>}
    {f && <Sheet title="New expense claim" onClose={() => setF(null)}><ErrorBox e={err} />
      <label className="card" style={{ display: 'grid', placeItems: 'center', padding: 18, borderStyle: 'dashed', cursor: 'pointer', boxShadow: 'none' }}><I.Camera size={26} style={{ color: 'var(--c-primary)' }} /><b className="small mt">Capture bill with camera</b><span className="small muted">or choose photo / PDF · multiple allowed</span>
        <input hidden type="file" accept="image/*,application/pdf" capture="environment" multiple onChange={e => setF({ ...f, files: [...f.files, ...Array.from(e.target.files ?? [])] })} /></label>
      {f.files.length > 0 && <div className="row wrap mt">{f.files.map((x: File, i: number) => <span key={i} className="badge b-green">{x.name.slice(0, 22)}</span>)}</div>}
      <div className="form mt" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="fld full"><label>Category</label><div className="seg">{(cats.data ?? []).map(c => <button key={c.id} className={f.category_id === c.id ? 'on' : ''} onClick={() => setF({ ...f, category_id: c.id })}>{c.name}</button>)}</div></div>
        <div className="fld"><label>Amount (₹)</label><input type="number" inputMode="decimal" value={f.submitted_amount ?? ''} onChange={e => setF({ ...f, submitted_amount: e.target.value })} /></div><div className="fld"><label>Date</label><input type="date" value={f.expense_date} onChange={e => setF({ ...f, expense_date: e.target.value })} /></div>
        <div className="fld"><label>Project</label><select value={f.project_id ?? ''} onChange={e => setF({ ...f, project_id: Number(e.target.value) || undefined })}><option value="">—</option>{projects.data?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="fld"><label>Site</label><select value={f.site_id ?? ''} onChange={e => setF({ ...f, site_id: Number(e.target.value) || undefined })}><option value="">—</option>{sites.data?.filter(s => !f.project_id || s.project_id === f.project_id).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div className="fld full"><label>Purpose</label><input value={f.purpose ?? ''} onChange={e => setF({ ...f, purpose: e.target.value })} placeholder="e.g. Fuel for site visit to Ayodhya Villa" /></div>
        <div className="fld full"><label>Details (optional)</label><textarea value={f.description ?? ''} onChange={e => setF({ ...f, description: e.target.value })} /></div></div>
      <div className="row mt"><button className="btn" style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={() => save(false)}>Save draft</button><button className="m-punch" style={{ flex: 2, padding: 12 }} disabled={busy} onClick={() => save(true)}>{busy ? 'Uploading…' : 'Submit claim'}</button></div></Sheet>}
  </div>;
}

function More({ start }: { start?: string }) {
  const { me, logout, reload } = useApp(); const toast = useToast(); const [seg, setSeg] = useState(start ?? 'profile');
  const prof = useLoad<any>('/me/profile'); const assets = useLoad<any[]>('/me/assets'); const tasks = useLoad<any[]>('/me/tasks'); const logs = useLoad<any[]>('/me/worklogs'); const audio = useLoad<any>('/me/audio'); const notes = useLoad<any[]>('/me/notifications');
  const [edit, setEdit] = useState<any>(null); const [wl, setWl] = useState<any>(null); const [err, setErr] = useState<any>(null); const player = useRef<HTMLAudioElement | null>(null);
  const segs: [string, string][] = [['profile', 'Profile'], ['insurance', 'Insurance'], ['assets', 'Assets'], ['tasks', 'Tasks'], ['worklog', 'Work log'], ['sounds', 'Sounds'], ['notifications', 'Alerts']];
  const p = prof.data;
  return <div className="m-body" style={{ marginTop: 12 }}>
    <div className="seg">{segs.map(([k, l]) => <button key={k} className={seg === k ? 'on' : ''} onClick={() => setSeg(k)}>{l}</button>)}</div>
    {seg === 'insurance' && <MyInsuranceWeb />}
    {seg === 'profile' && p && <div className="m-card"><div className="row mb"><div className="avatar" style={{ width: 54, height: 54, fontSize: 18 }}>{p.first_name[0]}{p.last_name?.[0]}</div><div><b style={{ fontSize: 17 }}>{p.first_name} {p.last_name}</b><div className="small muted">{p.employee_code} · {p.designation}</div></div></div>
      {[['Department', p.department], ['Project / site', `${p.project ?? '—'} / ${p.site ?? '—'}`], ['Reporting manager', p.manager_name], ['Shift', p.shift], ['Joining date', fmtDate(p.joining_date)], ['Mobile', p.phone], ['Email', p.email], ['Address', p.address], ['Emergency contact', `${p.emergency_contact_name ?? '—'} ${p.emergency_contact_phone ?? ''}`], ['Bank account', p.bank_account ?? '—'], ['Location consent', p.gps_consent_at && !p.gps_consent_revoked_at ? 'Granted (work hours only)' : 'Not granted']].map(([k, v]) => <div key={k} className="kv"><span className="muted small">{k}</span><span className="small" style={{ textAlign: 'right', maxWidth: '62%' }}>{v ?? '—'}</span></div>)}
      <div className="row mt"><button className="btn" onClick={() => setEdit(Object.fromEntries(p.self_editable_fields.filter((f: string) => f !== 'photo_file_id').map((f: string) => [f, p[f] ?? ''])))}><I.Pencil size={13} />Update my details</button>
        <button className="btn" onClick={async () => { const g = !(p.gps_consent_at && !p.gps_consent_revoked_at); await post('/me/gps-consent', { granted: g }); toast(g ? 'Location consent granted' : 'Location consent withdrawn – tracking stopped'); prof.reload(); reload(); }}>{p.gps_consent_at && !p.gps_consent_revoked_at ? 'Withdraw location consent' : 'Grant location consent'}</button>
        <button className="btn danger right" onClick={logout}><I.LogOut size={13} /></button></div></div>}
    {seg === 'assets' && <div className="m-card"><h2 className="mb">Assets issued to me</h2><div className="m-list">{(assets.data ?? []).map(a => <div key={a.assignment_id}><div className="stat" style={{ padding: 0 }}><div className="ic" style={{ background: 'var(--tint)', color: 'var(--c-primary)', width: 38, height: 38 }}>{a.category === 'Vehicle' ? <I.Car size={17} /> : a.category === 'Mobile' ? <I.Smartphone size={17} /> : a.category === 'SIM Card' ? <I.CreditCard size={17} /> : <I.Laptop size={17} />}</div></div>
      <div style={{ flex: 1 }}><b className="small">{a.name}</b><div className="small muted">{a.asset_code} · {a.serial_no ?? a.imei ?? a.registration_no ?? a.phone_number} · issued {fmtDate(a.issued_at)}</div></div>
      {a.acknowledged_at ? <Badge s="acknowledged" /> : <button className="btn sm primary" onClick={async () => { await post(`/me/assets/${a.assignment_id}/acknowledge`); toast('Receipt acknowledged'); assets.reload(); }}>Acknowledge</button>}</div>)}{!assets.data?.length && <div className="small muted">No assets issued</div>}</div></div>}
    {seg === 'tasks' && <div className="m-card"><h2 className="mb">My tasks</h2><div className="m-list">{(tasks.data ?? []).map(t => <div key={t.id}><div style={{ flex: 1 }}><b className="small">{t.title}</b><div className="small muted">{t.project ?? ''} · due {fmtDate(t.due_date)}</div><div className="row" style={{ marginTop: 4 }}><Badge s={t.priority} /><Badge s={t.status} /></div></div>
      {['open', 'reopened'].includes(t.status) && <button className="btn sm" onClick={async () => { await post(`/me/tasks/${t.id}/status`, { status: 'in_progress' }); tasks.reload(); }}>Start</button>}
      {t.status === 'in_progress' && <button className="btn sm primary" onClick={async () => { const n = prompt('Completion note'); if (n == null) return; await post(`/me/tasks/${t.id}/status`, { status: 'submitted', completion_note: n }); toast('Submitted for review'); tasks.reload(); }}>Submit</button>}</div>)}{!tasks.data?.length && <div className="small muted">No tasks</div>}</div></div>}
    {seg === 'worklog' && <div className="m-card"><div className="row mb"><h2>Daily work log</h2><button className="btn sm primary right" onClick={() => setWl({ log_date: today(), activity_type: 'site_visit' })}><I.Plus size={13} />Add</button></div><div className="m-list">{(logs.data ?? []).map(l => <div key={l.id}><div style={{ flex: 1 }}><b className="small">{l.title}</b><div className="small muted">{fmtDate(l.log_date)} · {l.activity_type.replace(/_/g, ' ')}{l.hours ? ` · ${l.hours} h` : ''}{l.km_travelled ? ` · ${l.km_travelled} km` : ''}</div>{l.achievements && <div className="small" style={{ color: 'var(--c-success)' }}>✓ {l.achievements}</div>}</div><Badge s={l.status} /></div>)}</div></div>}
    {seg === 'sounds' && audio.data && <div className="m-card"><h2>My sounds</h2><div className="small muted mb">{audio.data.note}</div>
      {audio.data.events.map((ev: any) => { const opts = audio.data.library.filter((c: any) => c.category === ev.event_key || c.category === 'custom_ringtone'); const cur = audio.data.library.find((c: any) => c.id === ev.clip_id);
        return <div key={ev.event_key} className="kv" style={{ alignItems: 'center' }}><span className="small"><b style={{ textTransform: 'capitalize' }}>{ev.event_key.replace(/_/g, ' ')}</b><div className="muted">{ev.muted ? 'muted' : cur ? `${cur.title} · ${ev.source}` : 'system default'}</div></span>
          <span className="row" style={{ gap: 4 }}>{cur && <button className="btn sm ghost" onClick={() => { player.current?.pause(); player.current = new Audio(fileUrl(cur.file_id)); player.current.play().catch(() => {}); }}><I.Play size={12} /></button>}
            <select className="btn sm" style={{ maxWidth: 120 }} value={ev.muted ? 'mute' : ev.source === 'employee' ? ev.clip_id : ''} onChange={async e => { const v = e.target.value; await post('/me/audio/prefs', { event_key: ev.event_key, clip_id: v && v !== 'mute' ? Number(v) : null, enabled: v !== 'mute' }); audio.reload(); }}><option value="">Company default</option>{opts.map((c: any) => <option key={c.id} value={c.id}>{c.title}{c.owner_employee_id ? ' (mine)' : ''}</option>)}<option value="mute">Mute</option></select></span></div>; })}
      <label className="btn mt" style={{ width: '100%', justifyContent: 'center' }}><I.Upload size={14} />Upload my own ringtone / voice<input hidden type="file" accept="audio/*" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { await upload('/me/audio/clips', f, { title: f.name.replace(/\.[^.]+$/, ''), category: 'custom_ringtone', source: 'employee_upload' }); toast('Added to your sounds'); audio.reload(); } catch (er: any) { toast(er.message, true); } }} /></label></div>}
    {seg === 'notifications' && <div className="m-card"><div className="row mb"><h2>Notifications</h2><button className="btn sm ghost right" onClick={async () => { await post('/me/notifications/read'); notes.reload(); }}>Mark read</button></div>{(notes.data ?? []).map(n => <div key={n.id} className="kv" style={{ background: n.is_read ? undefined : 'var(--tint)', margin: '0 -8px', padding: '8px' }}><span className="small"><b>{n.title}</b><div className="muted">{n.body}</div></span><span className="small muted">{fmtDT(n.created_at)}</span></div>)}{!notes.data?.length && <div className="small muted">No notifications</div>}</div>}
    {edit && <Sheet title="Update my details" onClose={() => setEdit(null)}><ErrorBox e={err} /><div className="form" style={{ gridTemplateColumns: '1fr' }}>{Object.keys(edit).filter(k => k !== '__reason').map(k => <div key={k} className="fld"><label style={{ textTransform: 'capitalize' }}>{k.replace(/_/g, ' ')}</label><input value={edit[k]} onChange={e => setEdit({ ...edit, [k]: e.target.value })} /></div>)}</div><div className="small muted mt">Other details (salary, bank, designation) can only be changed by HR.</div>
      <div className="small muted mt">Bank, PAN, Aadhaar, date of birth and address changes go to HR for approval.</div>
      <div className="fld mt"><label>Reason (only needed for bank / ID / DOB / address change)</label><input value={edit.__reason ?? ''} onChange={e => setEdit({ ...edit, __reason: e.target.value })} /></div>
      <button className="m-punch mt" onClick={async () => { try {
        const CTL = ['bank_name', 'ifsc', 'bank_account', 'pan', 'aadhaar', 'date_of_birth', 'address']; const orig = prof.data ?? {}; const plain: any = {}; const ctl: any = {};
        for (const [k, v] of Object.entries(edit)) { if (k === '__reason') continue; if (CTL.includes(k)) { if (String(v ?? '').trim() !== String(k === 'date_of_birth' ? String(orig[k] ?? '').slice(0, 10) : orig[k] ?? '').trim()) ctl[k] = v; } else plain[k] = v; }
        if (Object.keys(ctl).length && !String(edit.__reason ?? '').trim()) { toast('Please write a reason for the bank / ID / DOB / address change', true); return; }
        if (Object.keys(plain).length) await patch('/me/profile', plain);
        if (Object.keys(ctl).length) { await post('/me/profile-change-requests', { ...ctl, reason: String(edit.__reason).trim() }); toast('Sent to HR for approval'); } else toast('Details updated');
        setEdit(null); prof.reload(); } catch (e) { setErr(e); } }}>Save</button></Sheet>}
    {wl && <Sheet title="Add work log" onClose={() => setWl(null)}><ErrorBox e={err} /><div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
      <div className="fld"><label>Date</label><input type="date" value={wl.log_date} onChange={e => setWl({ ...wl, log_date: e.target.value })} /></div><div className="fld"><label>Activity</label><select value={wl.activity_type} onChange={e => setWl({ ...wl, activity_type: e.target.value })}>{['site_visit', 'client_meeting', 'vendor_meeting', 'purchase', 'travel', 'office_work', 'other'].map(a => <option key={a} value={a}>{a.replace(/_/g, ' ')}</option>)}</select></div>
      <div className="fld full"><label>What did you do?</label><input value={wl.title ?? ''} onChange={e => setWl({ ...wl, title: e.target.value })} /></div><div className="fld"><label>Hours</label><input type="number" value={wl.hours ?? ''} onChange={e => setWl({ ...wl, hours: Number(e.target.value) })} /></div><div className="fld"><label>Km travelled</label><input type="number" value={wl.km_travelled ?? ''} onChange={e => setWl({ ...wl, km_travelled: Number(e.target.value) })} /></div>
      <div className="fld full"><label>Achievement / outcome</label><textarea value={wl.achievements ?? ''} onChange={e => setWl({ ...wl, achievements: e.target.value })} /></div></div>
      <button className="m-punch mt" onClick={async () => { try { await post('/me/worklogs', wl); toast('Work log saved'); setWl(null); logs.reload(); } catch (e) { setErr(e); } }}>Save</button></Sheet>}
  </div>;
}

function MLogin() {
  const { branding } = useApp(); const [v, setV] = useState({ email: '', password: '' }); const [err, setErr] = useState('');
  return <div className="phone"><div className="m-head" style={{ paddingBottom: 90, textAlign: 'center' }}><img src="/sdi-mark.png" alt="" style={{ width: 64, height: 64, background: '#fff', borderRadius: 16, padding: 6 }} /><h2 style={{ marginTop: 12 }}>{branding?.company_name}</h2><div style={{ fontSize: 10, letterSpacing: '.16em', opacity: .7 }}>{branding?.tagline}</div></div>
    <div className="m-body"><div className="m-card"><h2 className="mb">Employee login</h2>{err && <div className="err mb">{err}</div>}
      <div className="fld"><label>Employee ID or email</label><input value={v.email} onChange={e => setV({ ...v, email: e.target.value })} placeholder="SDI-0006" /></div><div className="fld mt"><label>Password</label><input type="password" value={v.password} onChange={e => setV({ ...v, password: e.target.value })} /></div>
      <button className="m-punch mt" onClick={async () => { try { const r = await post('/auth/login', v); setToken(r.token); location.reload(); } catch (e: any) { setErr(e.message); } }}>Login</button></div></div></div>;
}

function App() {
  const { me, loading } = useApp(); const start = typeof window !== 'undefined' ? new URLSearchParams(location.search).get('tab') : null;
  const [tab, setTab] = useState<Tab>(start === 'payslips' ? 'money' : 'home'); const [sub, setSub] = useState<string | undefined>(start === 'payslips' ? 'payslips' : undefined); const [k, setK] = useState(0);
  if (loading) return <div className="empty">Loading…</div>;
  if (!me) return <MLogin />;
  if (!me.employee) return <div className="phone"><div className="m-body" style={{ marginTop: 40 }}><div className="m-card">This login is not linked to an employee profile.</div></div></div>;
  const go = (t: Tab, s?: string) => { setTab(t); setSub(s); setK(x => x + 1); window.scrollTo(0, 0); };
  const nav: [Tab, any, string][] = [['home', I.Home, 'Home'], ['attendance', I.CalendarDays, 'Attendance'], ['requests', I.Plane, 'Leave'], ['money', I.Wallet, 'Money'], ['more', I.UserRound, 'Me']];
  return <div className="phone">
    {tab !== 'home' && <div className="m-head" style={{ paddingBottom: 20, borderRadius: '0 0 20px 20px' }}><div className="row"><button className="iconbtn" style={{ background: 'rgba(255,255,255,.12)', borderColor: 'transparent', color: '#fff' }} onClick={() => go('home')}><I.ChevronLeft size={16} /></button><b style={{ fontSize: 16 }}>{nav.find(n => n[0] === tab)?.[2]}</b></div></div>}
    <div key={k}>{tab === 'home' ? <Home go={go} /> : tab === 'attendance' ? <Attendance /> : tab === 'requests' ? <Requests start={sub} /> : tab === 'money' ? <Money start={sub} /> : <More start={sub} />}</div>
    <nav className="m-nav">{nav.map(([t, Ico, l]) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => go(t)}><Ico size={20} />{l}</button>)}</nav>
  </div>;
}
export default function Page() { return <AppProvider audience="employee"><ToastProvider><div className="mobile-stage"><App /><MobileLeaveNews /></div></ToastProvider></AppProvider>; }
function MobileLeaveNews() { const { me } = useApp(); return me?.employee ? <LeaveNewsWatcher /> : null; }
