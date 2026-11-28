import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Lock, CheckCircle2, Calculator, Eye, AlertTriangle, Pause, PlayCircle, ShieldCheck } from 'lucide-react';
import { useStore, update, emp, deptName, desigName, siteName, todayStr, nextId, inr, fmtD, notify, currentActor, Any } from './store';
import { Page, Card, Badge, Table, Modal, Form, Tabs, toast } from './ui';
import { payrollFor, nextPeriod, prevPeriod, monthDays, dayStatus } from './engine';
import { Info } from './admin1';

// ============================ 5 · GPS ============================
export function GPS() {
  const s = useStore();
  const [sel, setSel] = useState<Any>(s.gps[0]?.empId || null);
  const [step, setStep] = useState(7);
  const pts = [...s.sites.map((x: Any) => [x.lat, x.lng]), ...s.gps.flatMap((g: Any) => g.route.map((r: Any) => [r.lat, r.lng]))];
  const minLat = Math.min(...pts.map((p) => p[0])) - 0.025, maxLat = Math.max(...pts.map((p) => p[0])) + 0.02;
  const minLng = Math.min(...pts.map((p) => p[1])) - 0.02, maxLng = Math.max(...pts.map((p) => p[1])) + 0.06;
  const W = 800, H = 520;
  const X = (lng: number) => ((lng - minLng) / (maxLng - minLng)) * W;
  const Y = (lat: number) => H - ((lat - minLat) / (maxLat - minLat)) * H;
  const g = s.gps.find((x: Any) => x.empId === sel);
  const route = g ? g.route.slice(0, step + 1) : [];
  return (
    <Page title="GPS Live Map & Route History" sub="Module 5 · tracking only during punched-in work sessions with employee consent">
      <div className="alert info"><ShieldCheck size={18} />Preview shows SAMPLE positions. The live system shows only real app locations with accuracy and last-update time; stale data is marked, and tracking stops at punch-out.</div>
      <div className="grid gmap">
        <Card pad={false}>
          <div className="map-wrap">
            <svg viewBox={`0 0 ${W} ${H}`} className="map" role="img" aria-label="Site and employee map">
              <defs><pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="var(--line)" strokeWidth="1" /></pattern></defs>
              <rect width={W} height={H} fill="var(--map-bg)" /><rect width={W} height={H} fill="url(#grid)" />
              <path d={`M0 ${H * 0.72} C ${W * 0.3} ${H * 0.6}, ${W * 0.55} ${H * 0.95}, ${W} ${H * 0.8}`} stroke="var(--road)" strokeWidth="10" fill="none" />
              <text x="12" y={H * 0.7} className="map-lbl">NH-48</text>
              {s.sites.map((x: Any) => <g key={x.id}><circle cx={X(x.lng)} cy={Y(x.lat)} r={Math.max(14, x.radius / 9)} className="fence" /><circle cx={X(x.lng)} cy={Y(x.lat)} r="5" className="site-dot" />
                <text x={X(x.lng) + 10} y={Y(x.lat) - 10} className="map-lbl">{x.name}</text></g>)}
              {route.length > 1 && <polyline points={route.map((r: Any) => `${X(r.lng)},${Y(r.lat)}`).join(' ')} className="route" />}
              {s.gps.map((p: Any) => { const e = emp(p.empId); const stale = p.updatedMinAgo > 15; return (
                <g key={p.empId} onClick={() => setSel(p.empId)} className="emp-pin">
                  <circle cx={X(p.lng)} cy={Y(p.lat)} r="11" className={`pin ${stale ? 'stale' : ''} ${sel === p.empId ? 'sel' : ''}`} />
                  <text x={X(p.lng)} y={Y(p.lat) + 4} textAnchor="middle" className="pin-t">{e.name.split(' ').map((n: string) => n[0]).join('')}</text></g>); })}
            </svg>
          </div>
        </Card>
        <Card title="Active sessions">
          <ul className="list">{s.gps.map((p: Any) => { const e = emp(p.empId); return (
            <li key={p.empId} className={sel === p.empId ? 'on' : ''} onClick={() => { setSel(p.empId); setStep(7); }}>
              <b>{e.name}</b><span className="small muted">{siteName(e.siteId)}</span>
              <span className="small">±{p.accuracy} m · updated {p.updatedMinAgo} min ago {p.updatedMinAgo > 15 && <Badge tone="warn">Stale</Badge>} · 🔋{p.battery}%</span></li>); })}</ul>
          <p className="small muted">Not tracked: {s.employees.filter((e: Any) => !e.gpsConsent).map((e: Any) => e.name).join(', ')} (no consent)</p>
          {g && <><h3 className="mt">Route playback – {emp(g.empId).name}</h3>
            <input type="range" min="1" max={g.route.length - 1} value={step} onChange={(e) => setStep(Number(e.target.value))} className="range" aria-label="Route time" />
            <p className="small">Position at {g.route[step].t} · distance today ≈ {g.km} km</p></>}
        </Card>
      </div>
    </Page>
  );
}

// ============================ 8 · Payroll ============================
export function Payroll() {
  const s = useStore();
  const [period, setPeriod] = useState(nextPeriod());
  const [view, setView] = useState<Any>(null);
  const role = s.session.adminRole;
  const run = s.payroll[period];
  const live = useMemo(() => s.employees.filter((e: Any) => e.status !== 'Exited').map((e: Any) => payrollFor(e, period)), [s, period]);
  const rows = run ? run.lines : live.map((p: Any) => ({ empId: p.emp.id, gross: p.gross, payable: p.payable, days: p.days, earnings: p.earnings, deductions: p.deductions, net: p.net, warnings: p.warnings, lines: p.lines }));
  function calc() {
    if (!['Super Admin', 'HR Manager', 'Accountant'].includes(role)) return toast('Not permitted', 'bad');
    if (run && run.status === 'Locked') return toast('Payroll is locked – use an authorised adjustment', 'bad');
    update((st) => { st.payroll[period] = { status: 'Calculated', by: currentActor(), lines: live.map((p: Any) => ({ empId: p.emp.id, gross: p.gross, payable: p.payable, days: p.days, earnings: p.earnings, deductions: p.deductions, net: p.net, warnings: p.warnings, lines: p.lines })) }; },
      { action: 'Payroll calculated', target: period });
    toast('Payroll calculated – review warnings, then approve');
  }
  function approve() {
    if (!['Super Admin', 'HR Manager'].includes(role)) return toast('Only HR Manager / Super Admin can approve payroll', 'bad');
    update((st) => { st.payroll[period].status = 'Approved'; st.payroll[period].approvedBy = currentActor(); }, { action: 'Payroll approved', target: period }); toast('Payroll approved');
  }
  function lock() {
    if (role !== 'Super Admin') return toast('Only Super Admin can lock payroll', 'bad');
    const w = run.lines.filter((l: Any) => l.warnings.length).length;
    if (w) return toast(`${w} employees have warnings (pending leave / missed punch). Resolve first.`, 'bad');
    update((st) => { st.payroll[period].status = 'Locked'; st.payroll[period].lockedBy = currentActor(); st.payroll[period].lines.forEach((l: Any) => notify(l.empId, `Payslip ${period} available`, `Net pay ${inr(l.net)}`)); },
      { action: 'Payroll locked & payslips published', target: period });
    toast('Payroll locked – payslips published to employees');
  }
  const tot = (k: string) => rows.reduce((a: number, r: Any) => a + r[k], 0);
  return (
    <Page title="Payroll & Salary Calculation" sub="Module 8 · per-employee rules, approved leave, overtime, allowances, reasons for every deduction"
      actions={<><select className="inp" value={period} onChange={(e) => setPeriod(e.target.value)}>{[nextPeriod(), prevPeriod()].map((p) => <option key={p}>{p}</option>)}</select>
        <button className="btn" onClick={calc}><Calculator size={16} />Calculate</button>
        {run && run.status === 'Calculated' && <button className="btn primary" onClick={approve}><CheckCircle2 size={16} />Approve</button>}
        {run && run.status === 'Approved' && <button className="btn primary" onClick={lock}><Lock size={16} />Lock & publish payslips</button>}</>}>
      <div className="steps">{['Preview', 'Calculated', 'Approved', 'Locked'].map((x, i) => <span key={x} className={`stp ${(run ? ['Calculated', 'Approved', 'Locked'].indexOf(run.status) + 1 : 0) >= i ? 'on' : ''}`}>{i + 1}. {x}</span>)}</div>
      {!run && <div className="alert info">Live preview – nothing is saved until you Calculate. Mid-month periods project remaining days as payable.</div>}
      <div className="kpis k4"><div className="kpi"><b>{inr(tot('gross'))}</b><span className="muted small">Gross</span></div><div className="kpi"><b className="ok-t">+{inr(tot('earnings'))}</b><span className="muted small">Allowances / OT / reimbursements</span></div>
        <div className="kpi"><b className="bad-t">−{inr(tot('deductions'))}</b><span className="muted small">Deductions (rule-based)</span></div><div className="kpi"><b>{inr(tot('net'))}</b><span className="muted small">Net payable</span></div></div>
      <Card pad={false}><div className="pad"><Table rows={rows.map((r: Any) => ({ ...r, id: r.empId }))} onRow={(r: Any) => setView(r)} cols={[
        { h: 'Employee', text: (r: Any) => emp(r.empId).name, render: (r: Any) => <><b>{emp(r.empId).name}</b><div className="small muted">{emp(r.empId).code}</div></> },
        { h: 'Payable days', right: true, text: (r: Any) => `${r.payable}/${r.days}` }, { h: 'Gross', right: true, text: (r: Any) => inr(r.gross), sort: (r: Any) => r.gross },
        { h: 'Earnings', right: true, text: (r: Any) => inr(r.earnings) }, { h: 'Deductions', right: true, text: (r: Any) => inr(r.deductions) }, { h: 'Net', right: true, render: (r: Any) => <b>{inr(r.net)}</b>, sort: (r: Any) => r.net },
        { h: 'Check', render: (r: Any) => (r.warnings.length ? <Badge tone="warn">{r.warnings.length} warning</Badge> : <Badge tone="ok">OK</Badge>), text: (r: Any) => r.warnings.length }]} /></div></Card>
      {view && <Modal title={`${emp(view.empId).name} · ${period}`} onClose={() => setView(null)} wide>
        <div className="grid g4 tight"><Info k="Gross" v={inr(view.gross)} /><Info k="Payable days" v={`${view.payable}/${view.days}`} /><Info k="Deductions" v={inr(view.deductions)} /><Info k="Net" v={inr(view.net)} /></div>
        {view.warnings.map((w: string) => <div key={w} className="alert warn"><AlertTriangle size={16} />{w}</div>)}
        <Table search={false} rows={view.lines.map((l: Any, i: number) => ({ ...l, id: i }))} empty="No deductions or extra earnings – full salary" cols={[
          { h: 'Item', key: 'label' }, { h: 'Calculation', key: 'detail' }, { h: 'Rule', key: 'rule' }, { h: 'Amount', right: true, render: (l: Any) => <b className={l.amount < 0 ? 'bad-t' : 'ok-t'}>{l.amount < 0 ? '−' : '+'}{inr(Math.abs(l.amount))}</b> }]} />
      </Modal>}
    </Page>
  );
}

// ============================ 9 · Payslips ============================
export function Payslips() {
  const s = useStore();
  const [view, setView] = useState<Any>(null);
  const periods = Object.keys(s.payroll).filter((p) => s.payroll[p].status === 'Locked');
  const rows = periods.flatMap((p) => s.payroll[p].lines.map((l: Any) => ({ ...l, period: p, id: `${p}-${l.empId}` })));
  return (
    <Page title="Salary Slips" sub="Module 9 · only finalised (locked) payroll produces payslips; employees download them in the app">
      {!rows.length && <div className="alert info">No payslips yet. Go to Payroll → Calculate → Approve → Lock to publish them.</div>}
      <Card pad={false}><div className="pad"><Table rows={rows} onRow={setView} filters={[{ key: 'p', label: 'Period', get: (r: Any) => r.period }]} cols={[
        { h: 'Period', key: 'period' }, { h: 'Employee', text: (r: Any) => emp(r.empId).name }, { h: 'Net pay', right: true, text: (r: Any) => inr(r.net) }, { h: 'Status', render: () => <Badge tone="ok">Published</Badge> }]} /></div></Card>
      {view && <Modal title="Payslip" wide onClose={() => setView(null)}><PayslipDoc line={view} period={view.period} /></Modal>}
    </Page>
  );
}
export function PayslipDoc({ line, period }: Any) {
  const s = useStore(); const e = emp(line.empId);
  const earn = line.lines.filter((l: Any) => l.kind === 'earning'); const ded = line.lines.filter((l: Any) => l.kind === 'deduction');
  return (
    <div className="slip">
      <div className="slip-head">{s.company.logo ? <img src={s.company.logo} alt="" /> : <span className="logo-fallback">SD</span>}<div><b>{s.company.name}</b><span className="small">{s.company.tagline}</span></div><span className="grow" /><b>Payslip · {period}</b></div>
      <div className="grid g3 tight"><Info k="Employee" v={`${e.name} (${e.code})`} /><Info k="Designation" v={desigName(e.desig)} /><Info k="Department" v={deptName(e.dept)} />
        <Info k="Payable days" v={`${line.payable} / ${line.days}`} /><Info k="Bank" v={`${e.bank?.name || ''} ${e.bank?.acc || ''}`} /><Info k="Status" v="Finalised" /></div>
      <div className="grid g2 mt">
        <table className="t"><thead><tr><th>Earnings</th><th className="right">₹</th></tr></thead><tbody><tr><td>Gross salary</td><td className="right num">{inr(line.gross)}</td></tr>
          {earn.map((l: Any, i: number) => <tr key={i}><td>{l.label}<div className="small muted">{l.detail}</div></td><td className="right num">{inr(l.amount)}</td></tr>)}</tbody></table>
        <table className="t"><thead><tr><th>Deductions</th><th className="right">₹</th></tr></thead><tbody>{ded.length ? ded.map((l: Any, i: number) => <tr key={i}><td>{l.label}<div className="small muted">{l.detail}</div></td><td className="right num">{inr(-l.amount)}</td></tr>) : <tr><td colSpan={2} className="muted">None</td></tr>}</tbody></table>
      </div>
      <div className="slip-net"><span>Net pay</span><b>{inr(line.net)}</b></div>
      <p className="small muted">Preview of the PDF payslip. The final system generates a downloadable PDF for each finalised period.</p>
    </div>
  );
}

// ============================ 10–12 · Leave ============================
export function Leave() {
  const s = useStore();
  const [tab, setTab] = useState('approvals');
  const [open, setOpen] = useState<Any>(null);
  const [comment, setComment] = useState('');
  const [hol, setHol] = useState<Any>({ date: '', name: '', scope: 'Company' });
  const actor = currentActor(); const role = s.session.adminRole;
  function act(l: Any, ok: boolean, override = false) {
    if (!ok && !comment.trim()) return toast('Rejection needs a comment', 'bad');
    const mine = l.chain.find((c: Any) => c.who === actor && c.d === 'Pending');
    if (!mine && !override) return toast(`${actor} is only notified for this request – not an approver at the current stage`, 'bad');
    update((st) => {
      const x = st.leaves.find((y: Any) => y.id === l.id);
      const at = todayStr();
      if (override) x.chain.push({ who: actor, role: 'Super Admin (direct)', d: ok ? 'Approved' : 'Rejected', c: comment, at });
      else Object.assign(x.chain.find((c: Any) => c.who === actor && c.d === 'Pending'), { d: ok ? 'Approved' : 'Rejected', c: comment, at });
      const anyOne = x.emergency || st.workflows.find((w: Any) => w.id === x.workflowId)?.mode.includes('any one');
      if (!ok) x.status = 'Rejected';
      else if (override || anyOne || x.chain.every((c: Any) => c.d === 'Approved' || c.d === 'Skipped')) x.status = 'Approved';
      else { const nxt = x.chain.find((c: Any) => c.d === 'Waiting'); if (nxt) nxt.d = 'Pending'; }
      if (x.status !== 'Pending') x.chain.forEach((c: Any) => { if (['Pending', 'Waiting'].includes(c.d)) c.d = 'Skipped'; });
      notify(x.empId, `${x.type} ${x.status === 'Pending' ? 'stage approved' : x.status}`, `By ${actor} on ${new Date().toLocaleString('en-IN')}${comment ? ` – “${comment}”` : ''}`);
    }, { action: `Leave ${ok ? 'approved' : 'rejected'}${override ? ' (direct admin)' : ''}`, target: `${emp(l.empId).name} ${l.type} ${l.from}` });
    setComment(''); setOpen(null); toast(ok ? 'Approved – employee notified, attendance & payroll updated' : 'Rejected – employee notified');
  }
  const bal = (e: Any, t: Any) => t.quota - s.leaves.filter((l: Any) => l.empId === e.id && l.type === t.code && l.status === 'Approved').reduce((a: number, l: Any) => a + l.days, 0);
  return (
    <Page title="Leave, Approvals & Permissions" sub="Modules 10–12 · leave types, holidays, weekly offs, smart approval workflows and salary treatment">
      <Tabs value={tab} onChange={setTab} tabs={[['approvals', `Requests (${s.leaves.filter((l: Any) => l.status === 'Pending').length} pending)`], ['balances', 'Balances'], ['types', 'Leave types & policy'], ['holidays', 'Holidays'], ['workflows', 'Approval workflows']]} />
      {tab === 'approvals' && <Card pad={false}><div className="pad"><p className="small muted">Signed in as <b>{actor}</b> ({role}). Only the approver at the current stage can decide; others are notified only.</p>
        <Table rows={[...s.leaves].sort((a: Any, b: Any) => Number(b.emergency && b.status === 'Pending') - Number(a.emergency && a.status === 'Pending') || b.id - a.id)} onRow={setOpen}
          filters={[{ key: 's', label: 'Status', get: (l: Any) => l.status }, { key: 't', label: 'Type', get: (l: Any) => l.type }]} cols={[
            { h: 'Employee', text: (l: Any) => emp(l.empId).name, render: (l: Any) => <><b>{emp(l.empId).name}</b>{l.emergency && <Badge tone="bad">EMERGENCY</Badge>}</> },
            { h: 'Type', text: (l: Any) => (s.leaveTypes.find((t: Any) => t.code === l.type) || {}).name }, { h: 'When', text: (l: Any) => `${fmtD(l.from)}${l.to !== l.from ? ` → ${fmtD(l.to)}` : ''}` },
            { h: 'Duration', key: 'dur' }, { h: 'Reason', key: 'reason' }, { h: 'Status', render: (l: Any) => <Badge>{l.status}</Badge>, text: (l: Any) => l.status }]} /></div></Card>}
      {tab === 'balances' && <Card pad={false}><div className="pad"><Table rows={s.employees.filter((e: Any) => e.status === 'Active')} cols={[{ h: 'Employee', key: 'name' },
        ...s.leaveTypes.filter((t: Any) => t.quota > 0).map((t: Any) => ({ h: t.code, right: true, text: (e: Any) => bal(e, t) }))]} /></div></Card>}
      {tab === 'types' && <Card><Table search={false} rows={s.leaveTypes} cols={[{ h: 'Code', key: 'code' }, { h: 'Name', key: 'name' }, { h: 'Yearly quota', right: true, key: 'quota' },
        { h: 'Salary', render: (t: Any) => <button className="btn sm" onClick={() => update((st) => { const x = st.leaveTypes.find((y: Any) => y.id === t.id); x.paid = !x.paid; }, { action: 'Leave salary treatment changed', target: t.name })}>{t.paid ? 'Paid' : 'Unpaid (LOP)'}</button> },
        { h: 'Half day', text: (t: Any) => (t.halfDay ? 'Yes' : '—') }, { h: 'Hourly', text: (t: Any) => (t.hourly ? 'Yes' : '—') }]} />
        <p className="small muted mt">Click Paid/Unpaid to change salary treatment. In the final system each change is versioned, effective-dated and needs approval.</p></Card>}
      {tab === 'holidays' && <Card>
        <div className="row mb"><input type="date" className="inp" value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} /><input className="inp" placeholder="Holiday name" value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })} />
          <select className="inp" value={hol.scope} onChange={(e) => setHol({ ...hol, scope: e.target.value })}>{['Company', 'Optional', ...s.departments.map((d: Any) => d.name)].map((x) => <option key={x}>{x}</option>)}</select>
          <button className="btn primary" onClick={() => { if (!hol.date || !hol.name) return; update((st) => { st.holidays.push({ ...hol, id: nextId() }); st.holidays.sort((a: Any, b: Any) => (a.date > b.date ? 1 : -1)); }, { action: 'Holiday added', target: hol.name }); setHol({ date: '', name: '', scope: 'Company' }); toast('Holiday added – attendance & payroll updated'); }}><Plus size={16} />Add</button></div>
        <Table rows={s.holidays} cols={[{ h: 'Date', text: (h: Any) => fmtD(h.date) }, { h: 'Holiday', key: 'name' }, { h: 'Applies to', key: 'scope' }]} />
        <p className="small muted mt">Individual weekly offs are set on the employee or shift (Shift & Roster).</p></Card>}
      {tab === 'workflows' && <div className="grid g2">{s.workflows.map((w: Any) => <Card key={w.id} title={w.name} right={<Badge tone="info">{w.mode}</Badge>}>
        <p className="small muted">Applies to: {w.scope}</p>
        <div className="flow">{w.steps.map((st: string[], i: number) => <React.Fragment key={i}>{i > 0 && <span className="arrow">→</span>}<div className="flow-step"><span className="small muted">Stage {i + 1}{st.length > 1 ? ' · parallel' : ''}</span>{st.map((r) => <b key={r}>{r}</b>)}</div></React.Fragment>)}</div>
        <p className="small mt"><b>Notify only (no approval rights):</b> {w.notify.join(', ')}</p></Card>)}</div>}
      {open && <Modal title={`${emp(open.empId).name} – ${(s.leaveTypes.find((t: Any) => t.code === open.type) || {}).name}`} onClose={() => setOpen(null)} wide
        footer={open.status === 'Pending' ? <><input className="inp grow" placeholder="Comment (required to reject)" value={comment} onChange={(e) => setComment(e.target.value)} />
          <button className="btn ok" onClick={() => act(open, true)}>Approve</button><button className="btn bad" onClick={() => act(open, false)}>Reject</button>
          {role === 'Super Admin' && <button className="btn" onClick={() => act(open, true, true)}>Direct admin approve</button>}</> : null}>
        <div className="grid g3 tight"><Info k="When" v={`${fmtD(open.from)} → ${fmtD(open.to)}`} /><Info k="Duration" v={open.dur} /><Info k="Status" v={open.status} /><Info k="Reason" v={open.reason} />
          <Info k="Workflow" v={(s.workflows.find((w: Any) => w.id === open.workflowId) || {}).name} /><Info k="Salary treatment" v={(s.leaveTypes.find((t: Any) => t.code === open.type) || {}).paid ? 'Paid (as per policy)' : 'Unpaid'} /></div>
        {open.match && <div className="alert ok mt">{open.match}</div>}
        <h3 className="mt">Approval chain</h3>
        <ul className="chain">{open.chain.map((c: Any, i: number) => <li key={i} className={c.d.toLowerCase()}><b>{c.who}</b> <span className="muted small">{c.role}</span> <Badge>{c.d}</Badge>{c.c && <div className="small">“{c.c}”</div>}{c.at && <div className="small muted">{c.at}</div>}</li>)}</ul>
      </Modal>}
    </Page>
  );
}

// ============================ 15 · Allowances ============================
export function Allowances() {
  const s = useStore();
  const [tab, setTab] = useState('assign');
  const [edit, setEdit] = useState<Any>(null);
  const [type, setType] = useState<Any>(null);
  const tname = (id: number) => (s.allowanceTypes.find((t: Any) => t.id === id) || {}).name;
  return (
    <Page title="Allowances & Benefits" sub="Module 15 · petrol, mobile, site, food, travel, accommodation and custom allowances"
      actions={<><button className="btn" onClick={() => setType({ method: 'Fixed monthly' })}><Plus size={16} />Allowance type</button><button className="btn primary" onClick={() => setEdit({ status: 'Active', from: todayStr() })}><Plus size={16} />Assign</button></>}>
      <Tabs value={tab} onChange={setTab} tabs={[['assign', 'Assignments'], ['types', 'Allowance types']]} />
      {tab === 'assign' && <Card pad={false}><div className="pad"><Table rows={s.allowances} cols={[{ h: 'Employee', text: (a: Any) => emp(a.empId).name }, { h: 'Allowance', text: (a: Any) => tname(a.typeId) },
        { h: 'Method', text: (a: Any) => (s.allowanceTypes.find((t: Any) => t.id === a.typeId) || {}).method }, { h: 'Rate / amount', right: true, text: (a: Any) => inr(a.value) },
        { h: 'Effective', text: (a: Any) => `${fmtD(a.from)}${a.to ? ` → ${fmtD(a.to)}` : ''}` }, { h: 'Status', render: (a: Any) => <Badge>{a.status}</Badge>, text: (a: Any) => a.status },
        { h: '', nosort: true, render: (a: Any) => <button className="btn sm" onClick={() => update((st) => { const x = st.allowances.find((y: Any) => y.id === a.id); x.status = x.status === 'Active' ? 'Paused' : 'Active'; }, { action: `Allowance ${a.status === 'Active' ? 'paused' : 'resumed'}`, target: `${emp(a.empId).name} ${tname(a.typeId)}` })}>{a.status === 'Active' ? <><Pause size={14} />Pause</> : <><PlayCircle size={14} />Resume</>}</button> }]} /></div></Card>}
      {tab === 'types' && <Card><Table search={false} rows={s.allowanceTypes} cols={[{ h: 'Allowance', key: 'name' }, { h: 'Calculation', key: 'method' }, { h: 'Default rate', right: true, text: (t: Any) => (t.rate ? inr(t.rate) : '—') }, { h: 'Monthly limit', right: true, text: (t: Any) => inr(t.limit) }]} /></Card>}
      {edit && <Modal title="Assign allowance" onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={() => {
        if (!edit.empId || !edit.typeId) return toast('Choose employee and allowance', 'bad');
        update((st) => { st.allowances.push({ ...edit, id: nextId() }); }, { action: 'Allowance assigned', target: `${emp(edit.empId).name} ${tname(edit.typeId)}` }); setEdit(null); toast('Allowance assigned – included in next payroll');
      }}>Save</button>}><Form value={edit} onChange={setEdit} fields={[{ k: 'empId', label: 'Employee', type: 'select', num: true, options: s.employees.map((e: Any) => [e.id, e.name]) },
        { k: 'typeId', label: 'Allowance', type: 'select', num: true, options: s.allowanceTypes.map((t: Any) => [t.id, `${t.name} (${t.method})`]) }, { k: 'value', label: 'Rate / amount (₹)', type: 'number' },
        { k: 'from', label: 'Effective from', type: 'date' }, { k: 'to', label: 'Expiry (optional)', type: 'date' }]} /></Modal>}
      {type && <Modal title="New allowance type" onClose={() => setType(null)} footer={<button className="btn primary" onClick={() => { if (!type.name) return; update((st) => { st.allowanceTypes.push({ ...type, id: nextId() }); }, { action: 'Allowance type created', target: type.name }); setType(null); toast('Saved'); }}>Save</button>}>
        <Form value={type} onChange={setType} fields={[{ k: 'name', label: 'Name', req: true }, { k: 'method', label: 'Calculation', type: 'select', options: ['Fixed monthly', 'Per day at site', 'Per km', 'Per trip', 'Actual claim', 'Custom'] }, { k: 'rate', label: 'Default rate (₹)', type: 'number' }, { k: 'limit', label: 'Monthly limit (₹)', type: 'number' }]} /></Modal>}
    </Page>
  );
}
export { Eye, useEffect, useRef, monthDays, dayStatus };
