'use client';
import React, { useEffect, useState } from 'react';
import { Siren, FileDown, KeyRound } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, toast } from '@/components/ui';
import { Status } from '@/components/status';
import RequestDrawer, { durationText } from '@/components/RequestDrawer';
import { api, download, fmtD, hm, inr, saveSession, session, thisMonth, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';
import { MyAnnouncements, MyAssets, MyExit, MyExpenses, MyRecords, MySounds, MyTasks, MyWorkLog } from '@/components/MeMore';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export default function Me() {
  const [tab, setTab] = useState('leave');
  const [pw, setPw] = useState<any>(null);
  useEffect(() => { if (location.search.includes('password') || session()?.mustChangePassword) setPw({ current: '', next: '', again: '' }); const t = new URLSearchParams(location.search).get('tab'); if (t) setTab(t); }, []);
  const [profile, rProfile] = useLoad<any>('/me/profile');
  const [types] = useLoad<any[]>('/leave/types'); const [bal, rBal] = useLoad<any[]>('/leave/balances');
  const [mine, rMine] = useLoad<any[]>('/leave/requests?mine=true'); const [slips] = useLoad<any[]>('/me/payslips');
  const [month, setMonth] = useState(thisMonth()); const [att] = useLoad<any>(`/attendance/me?month=${month}`, [month]);
  const [apply, setApply] = useState<any>(null); const [em, setEm] = useState<any>(null); const [corr, setCorr] = useState<any>(null); const [edit, setEdit] = useState<any>(null); const [open, setOpen] = useState<number | null>(null);
  const refresh = () => { rBal(); rMine(); };
  async function submitApply() {
    const fd = new FormData();
    const t = (types || []).find((x: any) => x.id === Number(apply.leaveTypeId));
    const body: any = { leaveTypeId: apply.leaveTypeId, durationType: t?.category === 'permission' ? 'custom_time' : apply.durationType, startDate: apply.startDate, endDate: apply.durationType === 'multi_day' ? apply.endDate : apply.startDate,
      halfDaySession: apply.durationType === 'half_day' ? apply.halfDaySession : undefined, startTime: apply.startTime, endTime: apply.endTime, hours: apply.durationType === 'hourly' ? apply.hours : undefined, reason: apply.reason, description: apply.description, submittedVia: 'web' };
    if (apply.durationType === 'hourly') delete body.endTime;
    Object.entries(body).forEach(([k, v]) => v !== undefined && v !== '' && fd.append(k, String(v)));
    (apply.files || []).forEach((f: File) => fd.append('documents', f));
    if (await act(() => api('/leave/requests', { form: fd }), 'Submitted – your approver has been notified', toast, refresh)) setApply(null);
  }
  const t = apply && (types || []).find((x: any) => x.id === Number(apply.leaveTypeId));
  const lead = att ? new Date(`${att.days[0].date}T00:00:00Z`).getUTCDay() : 0;
  return (
    <Shell title="My Self-Service">
      <Page title={`Namaste, ${profile?.full_name?.split(' ')[0] || ''}`} sub={profile ? `${profile.code} · ${profile.designation || ''} · ${profile.department || ''}` : ''}
        actions={<><button className="btn" onClick={() => setPw({ current: '', next: '', again: '' })}><KeyRound size={16} />Change password</button><button className="btn danger" onClick={() => setEm({ startDate: todayIST(), endDate: '', reason: '' })}><Siren size={16} />Emergency leave</button>
          <button className="btn primary" onClick={() => setApply({ leaveTypeId: '', durationType: 'full_day', startDate: todayIST(), endDate: todayIST(), halfDaySession: 'first_half', hours: 1 })}>Apply leave / permission</button></>}>
        {bal && <div className="kpis">{bal.map((b: any) => <div key={b.leave_type_id} className="kpi"><b style={{ color: b.color }}>{b.available}</b><span className="small muted">{b.name} available</span><span className="small">used {b.used} · pending {b.pending}</span></div>)}</div>}
        <Tabs value={tab} onChange={setTab} tabs={[['leave', 'Leave'], ['attendance', 'Attendance'], ['payslips', 'Payslips'], ['expenses', 'Expenses'], ['tasks', 'Tasks'], ['worklog', 'Work log'], ['assets', 'Assets'], ['news', 'Announcements'], ['sounds', 'Sounds & reminders'], ['records', 'Documents & records'], ['profile', 'Profile'], ['exit', 'Resignation']]} />
        {tab === 'expenses' && <MyExpenses />}{tab === 'tasks' && <MyTasks />}{tab === 'worklog' && <MyWorkLog />}{tab === 'assets' && <MyAssets />}
        {tab === 'news' && <MyAnnouncements />}{tab === 'sounds' && <MySounds />}{tab === 'records' && <MyRecords />}{tab === 'exit' && <MyExit />}
        {tab === 'leave' && <Card><Table rows={mine || []} onRow={(r: any) => setOpen(r.id)} empty="No requests yet" cols={[{ h: 'Request', key: 'request_no' }, { h: 'Type', text: (r: any) => r.type_name }, { h: 'When', text: (r: any) => `${fmtD(r.start_date)}${r.end_date !== r.start_date ? ` → ${fmtD(r.end_date)}` : ''}` },
          { h: 'Duration', text: durationText }, { h: 'Status', render: (r: any) => <Status s={r.status} emergency={r.is_emergency} /> }, { h: 'Decision', text: (r: any) => (r.decided_by_name ? `${r.decided_by_name}${r.decision_comment ? ` – “${r.decision_comment}”` : ''}` : '—') }]} /></Card>}
        {tab === 'attendance' && att && <Card title={`Attendance ${month}`} right={<div className="row"><input type="month" className="inp sm" value={month} onChange={(e) => setMonth(e.target.value)} /><button className="btn sm" onClick={() => setCorr({ workDate: todayIST(), correctionType: 'missed_punch_out', time: '', reason: '' })}>Request correction</button></div>}>
          {att.rule && <p className="small muted">Your rule: full day {hm(att.rule.fullDayMin)}, half day {hm(att.rule.halfDayMin)}. Punch in/out from the Android app.</p>}
          <div className="cal">{DOW.map((d) => <div key={d} className="dow">{d}</div>)}{Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
            {att.days.map((d: any) => <div key={d.date} className={`cell ${['holiday', 'weekly_off'].includes(d.status) ? 'off' : ''}`} title={d.reason || d.warning || ''}><span className="num-d">{Number(d.date.slice(8))}</span><Status s={d.status} />{d.workedMin > 0 && <span className="small muted">{hm(d.workedMin)}</span>}</div>)}</div></Card>}
        {tab === 'payslips' && <Card><Table rows={(slips || []).map((s: any) => ({ ...s, id: s.period }))} empty="No finalised payslips yet" cols={[{ h: 'Month', key: 'period' }, { h: 'Gross', right: true, text: (s: any) => inr(s.gross) }, { h: 'Payable days', right: true, key: 'payable_days' }, { h: 'Net pay', right: true, render: (s: any) => <b>{inr(s.net)}</b> },
          { h: '', nosort: true, render: (s: any) => <button className="btn sm" onClick={() => download(`/me/payslips/${s.period}/pdf`, `Payslip-${s.period}.pdf`).catch((e) => toast(e.message, 'bad'))}><FileDown size={14} />Download PDF</button> }]} /></Card>}
        {tab === 'profile' && profile && <Card title="My profile" right={<button className="btn" onClick={() => setEdit({ mobile: profile.mobile, email: profile.email || '', address: profile.address || '', emergencyContact: profile.emergency_contact || '' })}>Edit</button>}>
          <div className="grid g3 tight">{[['Employee ID', profile.code], ['Mobile', profile.mobile], ['Email', profile.email], ['Manager', profile.manager_name], ['Project / site', [profile.project_name, profile.site_name].filter(Boolean).join(' · ')], ['Joining', fmtD(profile.joining_date)],
            ['Bank account', profile.bank_account], ['Emergency contact', profile.emergency_contact], ['GPS attendance consent', profile.gps_consent ? 'Given' : 'Not given']].map(([k, v]) => <div className="kv" key={k}><span className="small muted">{k}</span><b>{v || '—'}</b></div>)}</div>
          <button className="btn mt" onClick={() => act(() => api('/me/gps-consent', { body: { consent: !profile.gps_consent } }), profile.gps_consent ? 'Consent withdrawn' : 'Consent given', toast, rProfile)}>{profile.gps_consent ? 'Withdraw GPS consent' : 'Give GPS consent'}</button>
          <p className="small muted mt">Location is used only while you are punched in. Salary, bank and department can be changed only by HR.</p></Card>}
        {open && <RequestDrawer id={open} onClose={() => setOpen(null)} onChanged={refresh} />}
        {apply && <Modal title="Apply leave / permission" wide onClose={() => setApply(null)} footer={<button className="btn primary" onClick={submitApply}>Submit</button>}>
          <Form value={apply} onChange={setApply} cols={3} fields={[{ k: 'leaveTypeId', label: 'Type', type: 'select', num: true, req: true, options: (types || []).filter((x: any) => x.is_active).map((x: any) => [x.id, `${x.name}${x.category === 'permission' ? ' (permission)' : ''}`]) },
            ...(t?.category === 'permission' ? [{ k: 'startDate', label: 'Date', type: 'date' }, { k: 'startTime', label: 'From', type: 'time' }, { k: 'endTime', label: 'To', type: 'time' }] : [
              { k: 'durationType', label: 'Duration', type: 'select', empty: false, options: [['full_day', 'One day'], ['multi_day', 'Multiple days'], ...(t?.allow_half_day ? [['half_day', 'Half day']] : []), ...(t?.allow_hourly ? [['hourly', '1/2/3 hours'], ['custom_time', 'Custom time']] : [])] },
              { k: 'startDate', label: apply.durationType === 'multi_day' ? 'From' : 'Date', type: 'date' }, ...(apply.durationType === 'multi_day' ? [{ k: 'endDate', label: 'To', type: 'date' }] : []),
              ...(apply.durationType === 'half_day' ? [{ k: 'halfDaySession', label: 'Session', type: 'select', empty: false, options: [['first_half', 'First half'], ['second_half', 'Second half']] }] : []),
              ...(['hourly', 'custom_time'].includes(apply.durationType) ? [{ k: 'startTime', label: 'Start', type: 'time' }] : []), ...(apply.durationType === 'hourly' ? [{ k: 'hours', label: 'Hours', type: 'select', num: true, empty: false, options: [[1, '1 hour'], [2, '2 hours'], [3, '3 hours']] }] : []),
              ...(apply.durationType === 'custom_time' ? [{ k: 'endTime', label: 'End', type: 'time' }] : [])]),
            { k: 'reason', label: 'Reason', req: true, full: true }, { k: 'description', label: 'Details (optional)', type: 'textarea', full: true }]} />
          <label className="lbl">Supporting documents {t?.requires_document ? '(required)' : '(optional)'} – PDF / JPG / PNG</label>
          <input type="file" multiple accept=".pdf,image/png,image/jpeg" onChange={(e) => setApply({ ...apply, files: Array.from(e.target.files || []) })} />
        </Modal>}
        {em && <Modal title="🚨 Emergency leave" onClose={() => setEm(null)} footer={<button className="btn danger" onClick={async () => { if (await act(() => api('/leave/emergency', { body: { startDate: em.startDate, endDate: em.endDate || undefined, reason: em.reason || undefined, submittedVia: 'web' } }), 'Emergency request sent – managers and HR alerted', toast, refresh)) setEm(null); }}>Send now</button>}>
          <p className="small muted">Only the date is required. Add documents later from the request.</p>
          <Form value={em} onChange={setEm} fields={[{ k: 'startDate', label: 'From', type: 'date' }, { k: 'endDate', label: 'To (optional)', type: 'date' }, { k: 'reason', label: 'What happened? (optional)', full: true }]} /></Modal>}
        {corr && <Modal title="Attendance correction" onClose={() => setCorr(null)} footer={<button className="btn primary" onClick={async () => {
          const iso = corr.time ? new Date(`${corr.workDate}T${corr.time}:00+05:30`).toISOString() : undefined;
          const body: any = { workDate: corr.workDate, correctionType: corr.correctionType, reason: corr.reason };
          if (corr.correctionType === 'missed_punch_in' || corr.correctionType === 'wrong_time') body.requestedIn = iso; else body.requestedOut = iso;
          if (await act(() => api('/attendance/corrections', { body }), 'Request sent to your manager', toast)) setCorr(null);
        }}>Send</button>}><Form value={corr} onChange={setCorr} fields={[{ k: 'workDate', label: 'Date', type: 'date' }, { k: 'correctionType', label: 'Problem', type: 'select', empty: false, options: [['missed_punch_out', 'Forgot punch-out'], ['missed_punch_in', 'Forgot punch-in'], ['wrong_time', 'Wrong time']] },
          { k: 'time', label: 'Correct time', type: 'time' }, { k: 'reason', label: 'Reason', req: true, full: true }]} /></Modal>}
        {edit && <Modal title="Edit my details" onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/me/profile', { method: 'PATCH', body: edit }), 'Saved', toast, rProfile)) setEdit(null); }}>Save</button>}>
          <Form value={edit} onChange={setEdit} fields={[{ k: 'mobile', label: 'Mobile' }, { k: 'email', label: 'Email' }, { k: 'emergencyContact', label: 'Emergency contact' }, { k: 'address', label: 'Address', full: true }]} /></Modal>}
        {pw && <Modal title={session()?.mustChangePassword ? 'Set your own password to continue' : 'Change password'} onClose={() => !session()?.mustChangePassword && setPw(null)} footer={<button className="btn primary" onClick={async () => {
          if (pw.next !== pw.again) return toast('New passwords do not match', 'bad');
          if (await act(() => api('/auth/change-password', { body: { current: pw.current, next: pw.next } }), 'Password changed', toast)) { const s = session()!; saveSession({ ...s, mustChangePassword: false }, !!localStorage.getItem('sdi_admin_session')); setPw(null); }
        }}>Save</button>}>
          {session()?.mustChangePassword && <div className="alert warn">This is your first login – choose a new password (10+ characters with letters and numbers).</div>}
          <Form value={pw} onChange={setPw} cols={1} fields={[{ k: 'current', label: 'Current password', type: 'password' }, { k: 'next', label: 'New password', type: 'password' }, { k: 'again', label: 'Repeat new password', type: 'password' }]} /></Modal>}
        <Badge tone="muted">Leave balance and payslips come from the same database as the Android app</Badge>
      </Page>
    </Shell>
  );
}
