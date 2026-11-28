import React, { useState } from 'react';
import { Home, CalendarDays, Receipt, Bell, User, LogIn, LogOut, MapPin, Camera, AlertTriangle, Clock, Hourglass, ArrowLeft, Package, Wallet, FileText, Music, Megaphone, ClipboardList, ChevronRight, Siren, Fuel } from 'lucide-react';
import { useStore, update, emp, projName, siteName, todayStr, nextId, inr, fmtD, fromMin, notify, Any } from './store';
import { Badge, toast, playSound, readFile } from './ui';
import { dayStatus, shiftFor, ruleFor, payrollFor, nextPeriod } from './engine';
import { PayslipDoc } from './admin2';

const dist = (a: Any, b: Any) => { const R = 6371000, r = Math.PI / 180; const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const nowMin = () => { const d = new Date(Date.now() + 5.5 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

export function EmployeeApp() {
  const s = useStore();
  const me = emp(s.session.employeeId);
  const [tab, setTab] = useState('home');
  const [sub, setSub] = useState<string | null>(null);
  const unread = s.notifications.filter((n: Any) => n.empId === me.id && !n.read).length;
  const open = (k: string) => setSub(k);
  const Screen = sub ? SUBS[sub] : TABS[tab];
  return (
    <div className="phone-stage">
      <div className="phone">
        <div className="phone-status"><span>{new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</span><span>5G ▮▮▮ 🔋</span></div>
        <div className="app-bar">{sub ? <button className="icon-btn light" onClick={() => setSub(null)} aria-label="Back"><ArrowLeft size={20} /></button> : (s.company.logo ? <img src={s.company.logo} alt="" className="app-logo" /> : <span className="logo-fallback sm">SD</span>)}
          <b>{sub ? TITLES[sub] : tab === 'home' ? s.company.name : TITLES[tab]}</b><span className="grow" />
          <button className="icon-btn light" onClick={() => { setSub(null); setTab('alerts'); }} aria-label="Notifications"><Bell size={20} />{unread > 0 && <i className="dotn">{unread}</i>}</button></div>
        <div className="app-body"><Screen me={me} open={open} /></div>
        {!sub && <nav className="app-nav">{[['home', Home, 'Home'], ['leave', CalendarDays, 'Leave'], ['expense', Receipt, 'Expenses'], ['alerts', Bell, 'Alerts'], ['profile', User, 'Profile']].map(([k, I, l]: Any) =>
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><I size={20} /><span>{l}</span></button>)}</nav>}
      </div>
      <p className="small muted center phone-note">Employee Android app preview · signed in as {me.name}. Uses the same data as the Admin desktop.</p>
    </div>
  );
}
const TITLES: Any = { leave: 'Leave & Permissions', expense: 'Expenses & Work Log', alerts: 'Notifications', profile: 'My Profile', attendance: 'Attendance History', assets: 'My Assets',
  allowances: 'My Allowances', reimb: 'Reimbursements', payslips: 'Salary Slips', sounds: 'Ringtones & Reminders', news: 'Announcements', worklog: 'Daily Work Log', tasks: 'My Tasks' };

function HomeTab({ me, open }: Any) {
  const s = useStore();
  const today = todayStr();
  const a = s.attendance.find((x: Any) => x.empId === me.id && x.date === today);
  const st = dayStatus(me, today);
  const sh = shiftFor(me);
  const [gps, setGps] = useState<Any>(null);
  const site = s.sites.find((x: Any) => x.id === me.siteId);
  const hr = new Date(Date.now() + 5.5 * 3600e3).getUTCHours();
  function locate(kind: string) {
    if (!me.gpsConsent) return toast('Location consent not given – ask HR to enable GPS attendance for you', 'bad');
    setGps({ state: 'locating' });
    const done = (pos: Any | null) => {
      if (!pos) { setGps({ state: 'denied', kind }); return; }
      const d = site ? dist(pos, site) : 0;
      setGps({ state: 'ok', kind, ...pos, d, inside: site ? d <= site.radius : true });
    };
    try { navigator.geolocation.getCurrentPosition((p) => done({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }), () => done(null), { timeout: 6000, enableHighAccuracy: true }); }
    catch { done(null); }
  }
  async function punch(kind: string, pos: Any, selfie?: File) {
    if (selfie) await readFile(selfie);
    update((x) => {
      if (kind === 'in') x.attendance.push({ id: nextId(), empId: me.id, date: today, inMin: nowMin(), outMin: null, siteId: me.siteId, accuracy: pos.acc, selfie: !!selfie, source: 'Android', inGeofence: pos.inside });
      else { const r = x.attendance.find((y: Any) => y.empId === me.id && y.date === today); r.outMin = nowMin(); }
    }, { who: me.name, action: kind === 'in' ? 'Punched in' : 'Punched out', target: `${siteName(me.siteId)} ±${pos.acc} m${pos.inside ? '' : ' (outside geofence)'}` });
    const snd = s.sounds.find((x: Any) => x.id === (s.prefs[me.id]?.[kind === 'in' ? 'Attendance Success' : 'Check Out Thank You'])) || s.sounds.find((x: Any) => x.cat === (kind === 'in' ? 'Attendance Success' : 'Check Out Thank You'));
    if (snd) playSound(snd);
    setGps(null); toast(kind === 'in' ? 'Checked in – have a productive day!' : 'Checked out – thank you! Tracking stopped.');
  }
  return (
    <div className="app-pad">
      <div className="hello"><div><span className="small muted">{hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'},</span><h2>{me.name.split(' ')[0]}</h2><span className="small muted">{me.code} · {siteName(me.siteId)}</span></div>
        <span className="av big">{me.name.split(' ').map((x: string) => x[0]).join('')}</span></div>
      <div className="punch-card">
        <div className="row between"><div><span className="small">Today · {sh.name}</span><b className="big-t">{sh.start} – {sh.end}</b></div><Badge>{st.status}</Badge></div>
        <div className="row between mt"><span className="small">In {a ? fromMin(a.inMin) : '--:--'}</span><span className="small">Out {a?.outMin != null ? fromMin(a.outMin) : '--:--'}</span><span className="small">Need {(ruleFor(me).fullDayMin / 60).toFixed(1)}h</span></div>
        {!a && <button className="btn punch in" onClick={() => locate('in')}><LogIn size={20} />Punch In</button>}
        {a && a.outMin == null && <button className="btn punch out" onClick={() => locate('out')}><LogOut size={20} />Punch Out</button>}
        {a && a.outMin != null && <p className="small center mt">Day complete · {(((a.outMin - a.inMin - sh.breakMin) / 60)).toFixed(1)}h worked</p>}
        <p className="small gps-line"><MapPin size={14} />{!me.gpsConsent ? 'GPS consent not given' : a && a.outMin == null ? 'Location shared during work session only' : 'Location not tracked now'}</p>
      </div>
      {gps && <div className="sheet">
        {gps.state === 'locating' && <p>Getting your location…</p>}
        {gps.state === 'denied' && <><p className="small"><AlertTriangle size={14} /> Location permission is not available in this browser preview. The Android app asks for permission and uses the phone’s GPS.</p>
          <button className="btn" onClick={() => setGps({ state: 'ok', kind: gps.kind, lat: site?.lat, lng: site?.lng, acc: 9, d: 12, inside: true, sim: true })}>Simulate at {site ? site.name : 'office'} (preview only)</button></>}
        {gps.state === 'ok' && <><p><b>{gps.inside ? 'Inside geofence ✓' : 'Outside geofence'}</b><br /><span className="small">{site?.name} · {Math.round(gps.d)} m away · accuracy ±{gps.acc} m{gps.sim ? ' · simulated' : ''}</span></p>
          {!gps.inside && <p className="small bad-t">You can still punch – it will be flagged for your manager.</p>}
          <label className="btn"><Camera size={16} />Selfie & {gps.kind === 'in' ? 'Punch In' : 'Punch Out'}<input type="file" accept="image/*" capture="user" hidden onChange={(e) => punch(gps.kind, gps, e.target.files?.[0])} /></label>
          <button className="btn primary" onClick={() => punch(gps.kind, gps)}>{gps.kind === 'in' ? 'Punch In' : 'Punch Out'} without selfie</button></>}
        <button className="link" onClick={() => setGps(null)}>Cancel</button></div>}
      <button className="em-btn" onClick={() => open('emergency')}><Siren size={20} />Emergency leave</button>
      <div className="app-grid">{[['attendance', Clock, 'Attendance'], ['leaveapply', CalendarDays, 'Apply leave'], ['permission', Hourglass, 'Permission'], ['newexp', Receipt, 'Add expense'],
        ['worklog', ClipboardList, 'Work log'], ['tasks', ClipboardList, 'My tasks'], ['assets', Package, 'My assets'], ['allowances', Fuel, 'Allowances'], ['reimb', Wallet, 'Reimbursements'],
        ['payslips', FileText, 'Salary slips'], ['sounds', Music, 'Ringtones'], ['news', Megaphone, 'Announcements']].map(([k, I, l]: Any) =>
        <button key={k} className="app-tile" onClick={() => open(k)}><I size={22} /><span>{l}</span></button>)}</div>
    </div>
  );
}

function LeaveTab({ me, open }: Any) {
  const s = useStore();
  const mine = s.leaves.filter((l: Any) => l.empId === me.id).sort((a: Any, b: Any) => b.id - a.id);
  return (
    <div className="app-pad">
      <div className="bal-row">{s.leaveTypes.filter((t: Any) => t.quota > 0).map((t: Any) => <div key={t.code} className="bal-chip"><b>{t.quota - s.leaves.filter((l: Any) => l.empId === me.id && l.type === t.code && l.status === 'Approved').reduce((a: number, l: Any) => a + l.days, 0)}</b><span>{t.code}</span></div>)}</div>
      <div className="row mt"><button className="btn primary grow" onClick={() => open('leaveapply')}>Apply leave</button><button className="btn grow" onClick={() => open('permission')}>Permission</button></div>
      <h3 className="mt">My requests</h3>
      {mine.map((l: Any) => <div key={l.id} className="app-item"><div className="row between"><b>{(s.leaveTypes.find((t: Any) => t.code === l.type) || {}).name}</b><Badge>{l.status}</Badge></div>
        <span className="small">{fmtD(l.from)}{l.to !== l.from ? ` → ${fmtD(l.to)}` : ''} · {l.dur}</span>
        {l.chain.filter((c: Any) => c.c).map((c: Any, i: number) => <span key={i} className="small muted">“{c.c}” – {c.who}</span>)}</div>)}
      {!mine.length && <p className="small muted">No requests yet.</p>}
    </div>
  );
}

function ApplyLeave({ me, open, mode = 'leave' }: Any) {
  const s = useStore();
  const today = todayStr();
  const perm = mode === 'permission';
  const [f, setF] = useState<Any>(perm ? { type: 'LATE', from: today, start: shiftFor(me).start, hours: 1 } : { type: 'CL', dur: 'Full day', from: today, to: today, session: '1st half', hours: 1 });
  const types = s.leaveTypes.filter((t: Any) => (perm ? ['LATE', 'EARLY', 'BRK', 'HRP', 'WFH'].includes(t.code) : !['LATE', 'EARLY', 'BRK', 'HRP'].includes(t.code)));
  function submit() {
    if (!f.reason) return toast('Reason is required', 'bad');
    const isEm = f.type === 'EML';
    const wf = isEm ? 3 : perm ? 4 : me.dept === 4 ? 2 : 1;
    const mgr = me.managerId ? emp(me.managerId).name : 'Rajesh Shah';
    const chain = isEm ? [{ who: mgr, role: 'Reporting Manager', d: 'Pending' }, { who: 'Anita Desai', role: 'HR Manager', d: 'Pending' }, { who: 'Rajesh Shah', role: 'Company Head', d: 'Pending' }]
      : perm ? [{ who: mgr, role: 'Reporting Manager', d: 'Pending' }]
        : wf === 2 ? [{ who: mgr, role: 'Reporting Manager', d: 'Pending' }, { who: 'Anita Desai', role: 'HR Manager', d: 'Waiting' }]
          : [{ who: mgr, role: 'Reporting Manager', d: 'Pending' }, { who: 'Anita Desai', role: 'HR Manager', d: 'Waiting' }];
    const span = Math.max(1, Math.round((Date.parse(f.to || f.from) - Date.parse(f.from)) / 864e5) + 1);
    const days = perm ? 0 : f.dur === 'Half day' ? 0.5 : f.dur === 'Hourly' ? 0 : span;
    const end = perm || f.dur === 'Hourly' ? fromMin(Number(f.start.split(':')[0]) * 60 + Number(f.start.split(':')[1]) + Number(f.hours) * 60) : '';
    const dur = perm || f.dur === 'Hourly' ? `${f.start}–${end} (${f.hours}h)` : f.dur === 'Half day' ? `Half day (${f.session})` : `${span} day${span > 1 ? 's' : ''}`;
    update((x) => {
      x.leaves.push({ id: nextId(), empId: me.id, type: f.type, from: f.from, to: perm || f.dur !== 'Full day' ? f.from : f.to, dur, days, reason: f.reason, status: 'Pending', workflowId: wf, emergency: isEm, chain });
      chain.filter((c: Any) => c.d === 'Pending').forEach((c: Any) => { const ap = x.employees.find((e: Any) => e.name === c.who); if (ap) notify(ap.id, `${isEm ? '🚨 ' : ''}Approval needed`, `${me.name}: ${f.type} ${f.from}`); });
    }, { who: me.name, action: isEm ? 'Emergency leave submitted' : perm ? 'Permission requested' : 'Leave applied', target: `${f.type} ${f.from}` });
    toast(isEm ? 'Emergency request sent – managers & HR alerted' : 'Submitted – your approver has been notified');
    open(null);
  }
  const set = (k: string) => (e: Any) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="app-pad form-app">
      <label className="lbl">{perm ? 'Permission type' : 'Leave type'}</label>
      <div className="chips">{types.map((t: Any) => <button key={t.code} className={`chip ${f.type === t.code ? 'on' : ''}`} onClick={() => setF({ ...f, type: t.code })}>{t.name}</button>)}</div>
      {!perm && <><label className="lbl">Duration</label><div className="chips">{['Full day', 'Half day', 'Hourly'].map((d) => <button key={d} className={`chip ${f.dur === d ? 'on' : ''}`} onClick={() => setF({ ...f, dur: d })}>{d}</button>)}</div></>}
      <label className="lbl">{!perm && f.dur === 'Full day' ? 'From' : 'Date'}</label><input type="date" className="inp" value={f.from} onChange={set('from')} />
      {!perm && f.dur === 'Full day' && <><label className="lbl">To</label><input type="date" className="inp" value={f.to} min={f.from} onChange={set('to')} /></>}
      {!perm && f.dur === 'Half day' && <div className="chips">{['1st half', '2nd half'].map((x) => <button key={x} className={`chip ${f.session === x ? 'on' : ''}`} onClick={() => setF({ ...f, session: x })}>{x}</button>)}</div>}
      {(perm || f.dur === 'Hourly') && <><label className="lbl">Start time</label><input type="time" className="inp" value={f.start} onChange={set('start')} />
        <label className="lbl">Hours</label><div className="chips">{[1, 2, 3].map((h) => <button key={h} className={`chip ${Number(f.hours) === h ? 'on' : ''}`} onClick={() => setF({ ...f, hours: h })}>{h} hour{h > 1 ? 's' : ''}</button>)}<input className="inp mini" type="number" min="0.25" step="0.25" value={f.hours} onChange={set('hours')} aria-label="Custom hours" /></div></>}
      <label className="lbl">Reason</label><input className="inp" value={f.reason || ''} onChange={set('reason')} placeholder="Short reason" />
      <label className="lbl">Attachment (optional)</label><input type="file" accept="image/*,application/pdf" className="inp" />
      <button className="btn primary block-btn" onClick={submit}>Submit</button>
    </div>
  );
}

function Emergency({ me, open }: Any) {
  const [reason, setReason] = useState('');
  const s = useStore(); const today = todayStr();
  return (
    <div className="app-pad form-app">
      <div className="alert bad"><Siren size={18} />Only the date is needed. Your manager, HR and Company Head are alerted immediately.</div>
      <label className="lbl">What happened? (optional)</label><input className="inp" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button className="btn danger block-btn" onClick={() => {
        update((x) => { x.leaves.push({ id: nextId(), empId: me.id, type: 'EML', from: today, to: today, dur: 'Full day', days: 1, reason: reason || 'Emergency', status: 'Pending', workflowId: 3, emergency: true,
          chain: [{ who: me.managerId ? emp(me.managerId).name : 'Rajesh Shah', role: 'Reporting Manager', d: 'Pending' }, { who: 'Anita Desai', role: 'HR Manager', d: 'Pending' }, { who: 'Rajesh Shah', role: 'Company Head', d: 'Pending' }] }); },
        { who: me.name, action: 'Emergency leave submitted', target: today });
        toast('🚨 Emergency request sent'); open(null);
        void s;
      }}>Send emergency request for today</button>
    </div>
  );
}

function ExpenseTab({ me, open }: Any) {
  const s = useStore();
  const mine = s.expenses.filter((x: Any) => x.empId === me.id).sort((a: Any, b: Any) => b.id - a.id);
  const sum = (st: string[], k = 'amount') => mine.filter((x: Any) => st.includes(x.status)).reduce((a: number, x: Any) => a + (x[k] || 0), 0);
  return (
    <div className="app-pad">
      <div className="bal-row"><div className="bal-chip"><b>{inr(sum(['Submitted', 'Under Review']))}</b><span>Submitted</span></div><div className="bal-chip"><b>{inr(sum(['Approved', 'Payment Processing'], 'approved'))}</b><span>Approved</span></div><div className="bal-chip"><b>{inr(sum(['Paid'], 'approved'))}</b><span>Paid</span></div></div>
      <div className="row mt"><button className="btn primary grow" onClick={() => open('newexp')}><Camera size={16} />New expense</button><button className="btn grow" onClick={() => open('worklog')}>Work log</button></div>
      <h3 className="mt">My claims</h3>
      {mine.map((x: Any) => <div key={x.id} className="app-item"><div className="row between"><b>{x.category} · {inr(x.amount)}</b><Badge>{x.status}</Badge></div><span className="small">{x.no} · {fmtD(x.date)} · {projName(x.projectId)}</span>
        {x.approved != null && x.approved !== x.amount && <span className="small">Approved {inr(x.approved)}</span>}{x.payment && <span className="small muted">Paid {x.payment.method} {x.payment.ref}</span>}
        {x.status === 'Draft' && <button className="btn sm" onClick={() => update((y) => { const e = y.expenses.find((z: Any) => z.id === x.id); e.status = 'Submitted'; e.history.push('Submitted'); }, { who: me.name, action: 'Expense submitted', target: x.no })}>Submit draft</button>}</div>)}
    </div>
  );
}

function NewExpense({ me, open }: Any) {
  const s = useStore();
  const [f, setF] = useState<Any>({ category: 'Petrol', date: todayStr(), projectId: me.projectId || 1, siteId: me.siteId, amount: '', purpose: '' });
  const [files, setFiles] = useState<Any[]>([]);
  async function add(list: FileList | null) {
    const out: Any[] = [];
    for (const file of Array.from(list || [])) {
      if (!/^image\/|application\/pdf/.test(file.type)) { toast('Only photos or PDF bills', 'bad'); continue; }
      if (file.size > 5 * 1024 * 1024) { toast('Max 5 MB per bill', 'bad'); continue; }
      out.push({ name: file.name, type: file.type === 'application/pdf' ? 'pdf' : 'image', size: file.size, data: file.size < 600000 ? await readFile(file) : null });
    }
    setFiles([...files, ...out]);
  }
  function save(status: string) {
    if (!f.amount || Number(f.amount) <= 0 || !f.purpose) return toast('Amount and purpose are required', 'bad');
    if (status === 'Submitted' && !files.length) return toast('Attach the bill photo or PDF', 'bad');
    update((x) => { const n = x.expenses.length + 1; x.expenses.push({ id: nextId(), no: `EXP-${todayStr().slice(2, 7).replace('-', '')}-${String(n).padStart(4, '0')}`, empId: me.id, ...f, amount: Number(f.amount), status, approved: null, bills: files, payment: null, history: status === 'Submitted' ? ['Submitted'] : [] }); },
      { who: me.name, action: status === 'Draft' ? 'Expense draft saved' : 'Expense submitted', target: `${f.category} ${inr(f.amount)}` });
    toast(status === 'Draft' ? 'Saved as draft' : 'Claim submitted for approval'); open(null);
  }
  const set = (k: string, num = false) => (e: Any) => setF({ ...f, [k]: num ? Number(e.target.value) : e.target.value });
  return (
    <div className="app-pad form-app">
      <label className="lbl">Category</label><div className="chips">{['Petrol', 'Diesel', 'Food', 'Travel', 'Material', 'Other'].map((c) => <button key={c} className={`chip ${f.category === c ? 'on' : ''}`} onClick={() => setF({ ...f, category: c })}>{c}</button>)}</div>
      <label className="lbl">Amount (₹)</label><input className="inp" type="number" inputMode="decimal" value={f.amount} onChange={set('amount')} />
      <label className="lbl">Date</label><input className="inp" type="date" value={f.date} onChange={set('date')} />
      <label className="lbl">Project</label><select className="inp" value={f.projectId} onChange={set('projectId', true)}>{s.projects.map((p: Any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <label className="lbl">Site</label><select className="inp" value={f.siteId || ''} onChange={set('siteId', true)}><option value="">—</option>{s.sites.map((p: Any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <label className="lbl">Purpose</label><input className="inp" value={f.purpose} onChange={set('purpose')} placeholder="e.g. Site visit Vapi → Sarigam" />
      <label className="lbl">Bills</label>
      <div className="row"><label className="btn grow"><Camera size={16} />Camera<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => add(e.target.files)} /></label>
        <label className="btn grow"><FileText size={16} />Gallery / PDF<input type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => add(e.target.files)} /></label></div>
      <div className="thumbs">{files.map((b, i) => <span key={i} className="thumb">{b.data && b.type === 'image' ? <img src={b.data} alt="" /> : <FileText size={18} />}<span className="small">{b.name}</span></span>)}</div>
      <div className="row"><button className="btn grow" onClick={() => save('Draft')}>Save draft</button><button className="btn primary grow" onClick={() => save('Submitted')}>Submit claim</button></div>
    </div>
  );
}

function WorkLog({ me, open }: Any) {
  const s = useStore();
  const [f, setF] = useState<Any>({ kind: 'Site visit', projectId: me.projectId || 1, hours: 2, text: '' });
  return (
    <div className="app-pad form-app">
      <label className="lbl">Activity</label><div className="chips">{['Site visit', 'Client meeting', 'Vendor meeting', 'Purchase', 'Travel', 'Office work'].map((c) => <button key={c} className={`chip ${f.kind === c ? 'on' : ''}`} onClick={() => setF({ ...f, kind: c })}>{c}</button>)}</div>
      <label className="lbl">Project</label><select className="inp" value={f.projectId} onChange={(e) => setF({ ...f, projectId: Number(e.target.value) })}>{s.projects.map((p: Any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <label className="lbl">Hours</label><input className="inp" type="number" step="0.5" value={f.hours} onChange={(e) => setF({ ...f, hours: Number(e.target.value) })} />
      <label className="lbl">What did you do?</label><textarea className="inp" rows={3} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
      <button className="btn primary block-btn" onClick={() => { if (!f.text) return toast('Describe the work', 'bad'); update((x) => { x.workLogs.unshift({ ...f, id: nextId(), empId: me.id, date: todayStr(), photos: 0 }); }, { who: me.name, action: 'Work log added', target: f.kind }); toast('Work log saved'); open(null); }}>Save work log</button>
      <h3 className="mt">Recent</h3>{s.workLogs.filter((w: Any) => w.empId === me.id).map((w: Any) => <div key={w.id} className="app-item"><b>{w.kind} · {w.hours}h</b><span className="small">{fmtD(w.date)} · {projName(w.projectId)}</span><span className="small muted">{w.text}</span></div>)}
    </div>
  );
}

function AttendanceHist({ me }: Any) {
  const p = payrollFor(me, nextPeriod());
  const rows = p.cal.filter((c: Any) => c.date <= todayStr()).reverse();
  return <div className="app-pad">{rows.map((c: Any) => <div key={c.date} className="app-item row between"><div><b>{fmtD(c.date)}</b><span className="small muted">{c.a ? `${fromMin(c.a.inMin)} – ${c.a.outMin != null ? fromMin(c.a.outMin) : '…'}` : c.note || ''}</span></div><Badge>{c.status}</Badge></div>)}</div>;
}
function Assets({ me }: Any) {
  const s = useStore();
  const mine = s.assets.filter((a: Any) => a.empId === me.id);
  return <div className="app-pad">{mine.map((a: Any) => { const last = a.history[a.history.length - 1]; return (
    <div key={a.id} className="app-item"><b>{a.name}</b><span className="small">{a.code} · {a.serial}</span>
      {last?.ack === false ? <button className="btn sm primary" onClick={() => update((x) => { const y = x.assets.find((z: Any) => z.id === a.id); y.history[y.history.length - 1].ack = true; y.history.push({ at: todayStr(), text: `Acknowledged by ${me.name}`, ack: true }); }, { who: me.name, action: 'Asset acknowledged', target: a.code })}>Acknowledge receipt</button> : <span className="small ok-t">Acknowledged ✓</span>}</div>); })}
    {!mine.length && <p className="small muted">No company assets assigned.</p>}</div>;
}
function Allow({ me }: Any) {
  const s = useStore();
  const p = payrollFor(me, nextPeriod());
  const list = p.lines.filter((l: Any) => l.kind === 'earning' && l.rule === 'Allowance assignment');
  return <div className="app-pad">{list.map((l: Any, i: number) => <div key={i} className="app-item row between"><div><b>{l.label}</b><span className="small muted">{l.detail}</span></div><b>{inr(l.amount)}</b></div>)}
    {!list.length && <p className="small muted">No allowances assigned.</p>}<p className="small muted">Paused: {s.allowances.filter((a: Any) => a.empId === me.id && a.status !== 'Active').length}</p></div>;
}
function Reimb({ me }: Any) {
  const s = useStore();
  const list = s.expenses.filter((x: Any) => x.empId === me.id && ['Approved', 'Payment Processing', 'Paid'].includes(x.status));
  return <div className="app-pad">{list.map((x: Any) => <div key={x.id} className="app-item"><div className="row between"><b>{x.no}</b><Badge>{x.status}</Badge></div><span className="small">Approved {inr(x.approved)} of {inr(x.amount)}</span>
    <span className="small muted">{x.payment ? `Paid ${fmtD(x.payment.date)} · ${x.payment.method} ${x.payment.ref}` : x.payViaPayroll ? 'Will be paid with salary' : 'Waiting for payment'}</span></div>)}
    {!list.length && <p className="small muted">No approved claims yet.</p>}</div>;
}
function Payslips({ me }: Any) {
  const s = useStore();
  const [v, setV] = useState<Any>(null);
  const list = Object.keys(s.payroll).filter((p) => s.payroll[p].status === 'Locked').map((p) => ({ p, l: s.payroll[p].lines.find((x: Any) => x.empId === me.id) })).filter((x) => x.l);
  if (v) return <div className="app-pad"><button className="link" onClick={() => setV(null)}>← All payslips</button><PayslipDoc line={v.l} period={v.p} /></div>;
  return <div className="app-pad">{list.map((x) => <button key={x.p} className="app-item row between" onClick={() => setV(x)}><div><b>{x.p}</b><span className="small muted">Net {inr(x.l.net)}</span></div><ChevronRight size={18} /></button>)}
    {!list.length && <p className="small muted">No finalised payslips yet. They appear here after HR locks payroll.</p>}</div>;
}
function Sounds({ me }: Any) {
  const s = useStore();
  const cats = ['Attendance Reminder', 'Attendance Success', 'Check Out Thank You', 'Duty Ending Reminder'];
  async function up(f: File | undefined) {
    if (!f) return; if (!f.type.startsWith('audio/') || f.size > 1024 * 1024) return toast('Audio up to 1 MB', 'bad');
    const data = await readFile(f);
    update((x) => { x.sounds.push({ id: nextId(), name: `${me.name.split(' ')[0]} – ${f.name.replace(/\.[^.]+$/, '')}`, cat: 'Custom Ringtone', source: `Uploaded by ${me.name}`, data, licensed: false, active: true, assign: me.name }); }, { who: me.name, action: 'Personal sound uploaded', target: f.name });
    toast('Uploaded – available for your reminders');
  }
  return <div className="app-pad">
    <p className="small muted">Your phone’s silent / Do-Not-Disturb settings still apply. Reminders skip your approved leave and holidays.</p>
    {cats.map((c) => <div key={c} className="app-item"><b>{c}</b><div className="row"><select className="inp grow" value={s.prefs[me.id]?.[c] || ''} onChange={(e) => update((x) => { x.prefs[me.id] = { ...(x.prefs[me.id] || {}), [c]: Number(e.target.value) || undefined }; })}>
      <option value="">Company default</option>{s.sounds.filter((x: Any) => x.active && (x.cat === c || x.cat === 'Custom Ringtone')).map((x: Any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <button className="btn sm" onClick={() => playSound(s.sounds.find((x: Any) => x.id === s.prefs[me.id]?.[c]) || s.sounds.find((x: Any) => x.cat === c))}>▶</button></div></div>)}
    <label className="btn block-btn">Upload my ringtone<input type="file" accept="audio/*" hidden onChange={(e) => up(e.target.files?.[0])} /></label></div>;
}
function News() { const s = useStore(); return <div className="app-pad">{s.announcements.map((a: Any) => <div key={a.id} className="app-item"><b>{a.title}</b><span className="small">{a.body}</span><span className="small muted">{fmtD(a.at)}</span></div>)}</div>; }
function MyTasks({ me }: Any) {
  const s = useStore();
  return <div className="app-pad">{s.tasks.filter((t: Any) => t.empId === me.id).map((t: Any) => <div key={t.id} className="app-item"><div className="row between"><b>{t.title}</b><Badge>{t.status}</Badge></div>
    <span className="small">Due {fmtD(t.due)} · {t.progress}%</span>
    {!['Done', 'Submitted for approval'].includes(t.status) && <div className="row"><button className="btn sm" onClick={() => update((x) => { const y = x.tasks.find((z: Any) => z.id === t.id); y.progress = Math.min(100, y.progress + 20); y.status = 'In progress'; }, { who: me.name, action: 'Task progress', target: t.title })}>+20%</button>
      <button className="btn sm primary" onClick={() => update((x) => { const y = x.tasks.find((z: Any) => z.id === t.id); y.progress = 100; y.status = 'Submitted for approval'; }, { who: me.name, action: 'Task submitted', target: t.title })}>Mark complete</button></div>}</div>)}</div>;
}
function Alerts({ me }: Any) {
  const s = useStore();
  const list = s.notifications.filter((n: Any) => n.empId === me.id);
  return <div className="app-pad">{list.length > 0 && <button className="link" onClick={() => update((x) => { x.notifications.filter((n: Any) => n.empId === me.id).forEach((n: Any) => { n.read = true; }); })}>Mark all read</button>}
    {list.map((n: Any) => <div key={n.id} className={`app-item ${n.read ? '' : 'unread'}`}><b>{n.title}</b><span className="small">{n.body}</span><span className="small muted">{new Date(n.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</span></div>)}
    {!list.length && <p className="small muted">No notifications yet. Approvals and payments will appear here.</p>}</div>;
}
function Profile({ me, open }: Any) {
  const [f, setF] = useState<Any>({ mobile: me.mobile, emergency: me.emergency, email: me.email });
  return <div className="app-pad form-app">
    <div className="hello"><span className="av big">{me.name.split(' ').map((x: string) => x[0]).join('')}</span><div><h2>{me.name}</h2><span className="small muted">{me.code} · {me.type}</span></div></div>
    <div className="app-item"><span className="small muted">Shift</span><b>{shiftFor(me).name} · {shiftFor(me).start}–{shiftFor(me).end}</b><span className="small muted">Rule: {ruleFor(me).name}</span></div>
    <label className="lbl">Mobile</label><input className="inp" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} />
    <label className="lbl">Email</label><input className="inp" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
    <label className="lbl">Emergency contact</label><input className="inp" value={f.emergency} onChange={(e) => setF({ ...f, emergency: e.target.value })} />
    <p className="small muted">Salary, bank and department can only be changed by HR.</p>
    <button className="btn primary block-btn" onClick={() => { update((x) => Object.assign(x.employees.find((e: Any) => e.id === me.id), f), { who: me.name, action: 'Profile updated (self-service)', target: me.code }); toast('Profile updated'); }}>Save</button>
    <div className="app-item"><b>GPS consent</b><span className="small">{me.gpsConsent ? 'Given – location used only while punched in' : 'Not given'}</span>
      <button className="btn sm" onClick={() => update((x) => { const e = x.employees.find((y: Any) => y.id === me.id); e.gpsConsent = !e.gpsConsent; }, { who: me.name, action: me.gpsConsent ? 'GPS consent withdrawn' : 'GPS consent given', target: me.code })}>{me.gpsConsent ? 'Withdraw consent' : 'Give consent'}</button></div>
    <button className="btn block-btn" onClick={() => open('sounds')}>Ringtones & reminders</button>
  </div>;
}

const TABS: Any = { home: HomeTab, leave: LeaveTab, expense: ExpenseTab, alerts: Alerts, profile: Profile };
const SUBS: Any = { attendance: AttendanceHist, leaveapply: (p: Any) => <ApplyLeave {...p} />, permission: (p: Any) => <ApplyLeave {...p} mode="permission" />, emergency: Emergency, newexp: NewExpense, worklog: WorkLog,
  assets: Assets, allowances: Allow, reimb: Reimb, payslips: Payslips, sounds: Sounds, news: News, tasks: MyTasks };
Object.assign(TITLES, { leaveapply: 'Apply Leave', permission: 'Request Permission', emergency: 'Emergency Leave', newexp: 'New Expense' });
