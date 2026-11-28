import React, { useState } from 'react';
import { Users, UserCheck, UserX, CalendarDays, Clock, MapPin, ClipboardCheck, Wallet, Plus, Upload, Download, AlertTriangle, CheckCircle2, Building2, GitBranch, Play } from 'lucide-react';
import { useStore, update, emp, deptName, desigName, projName, siteName, todayStr, addDays, nextId, inr, fmtD, fromMin, toMin, notify, Any } from './store';
import { Page, Card, Badge, KPI, Table, Modal, Form, Tabs, Bars, Columns, Donut, toast, copyText } from './ui';
import { dayStatus, payrollFor, monthDays, ruleFor, shiftFor, nextPeriod } from './engine';

export const go = (k: string) => (window as Any).__go(k);

// ============================ 24 · Dashboard ============================
export function Dashboard() {
  const s = useStore();
  const today = todayStr();
  const active = s.employees.filter((e: Any) => e.status === 'Active');
  const st = active.map((e: Any) => dayStatus(e, today));
  const count = (f: (x: Any) => boolean) => st.filter(f).length;
  const present = count((x) => ['Working', 'Present', 'Late', 'Half day'].includes(x.status));
  const onLeave = count((x) => x.status === 'Leave');
  const late = count((x) => x.late);
  const pendL = s.leaves.filter((l: Any) => l.status === 'Pending').length;
  const pendE = s.expenses.filter((x: Any) => ['Submitted', 'Under Review'].includes(x.status)).length;
  const em = s.leaves.filter((l: Any) => l.status === 'Pending' && l.emergency);
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((d) => ({
    k: new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' }),
    v: s.attendance.filter((a: Any) => a.date === d).length,
  }));
  const pay = payrollPreviewTotal(s);
  return (
    <Page title="Overview Dashboard" sub={`Shree Deshik Infra · ${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`}
      actions={<><button className="btn" onClick={() => go('reports')}><Download size={16} />Reports</button><button className="btn primary" onClick={() => go('leave')}><ClipboardCheck size={16} />Approvals ({pendL + pendE})</button></>}>
      {em.length > 0 && <button className="alert bad block" onClick={() => go('leave')}><AlertTriangle size={18} />{em.length} emergency leave request waiting – {emp(em[0].empId).name}: “{em[0].reason}”</button>}
      <div className="kpis">
        <KPI icon={Users} label="Total employees" value={active.length} onClick={() => go('employees')} />
        <KPI icon={UserCheck} label="Present today" value={present} tone="ok" sub={`${Math.round((present / active.length) * 100)}% attendance`} onClick={() => go('attendance')} />
        <KPI icon={UserX} label="Absent / not marked" value={active.length - present - onLeave} tone="bad" onClick={() => go('attendance')} />
        <KPI icon={CalendarDays} label="On leave" value={onLeave} tone="info" onClick={() => go('leave')} />
        <KPI icon={Clock} label="Late today" value={late} tone="warn" onClick={() => go('attendance')} />
        <KPI icon={MapPin} label="Live GPS sessions" value={s.gps.length} tone="info" sub="sample positions" onClick={() => go('gps')} />
        <KPI icon={ClipboardCheck} label="Pending approvals" value={pendL + pendE + s.corrections.filter((c: Any) => c.status === 'Pending').length} tone="warn" onClick={() => go('leave')} />
        <KPI icon={Wallet} label={`Payroll ${nextPeriod()} (preview)`} value={inr(pay)} onClick={() => go('payroll')} />
      </div>
      <div className="grid g3">
        <Card title="Today’s attendance">
          <Donut center={`${Math.round((present / active.length) * 100)}%`} sub="present" parts={[
            { k: 'Present', v: present - late, c: '#16A34A' }, { k: 'Late', v: late, c: '#D97706' }, { k: 'On leave', v: onLeave, c: '#2563EB' }, { k: 'Absent / not marked', v: active.length - present - onLeave, c: '#DC2626' }]} />
        </Card>
        <Card title="Attendance – last 7 days"><Columns data={week} /></Card>
        <Card title="Project-wise deployment">
          <Bars data={s.projects.map((p: Any) => ({ k: p.name, v: active.filter((e: Any) => e.projectId === p.id).length }))} />
          <p className="small muted" style={{ marginTop: 10 }}>Head office staff: {active.filter((e: Any) => !e.projectId).length}</p>
        </Card>
      </div>
      <div className="grid g2">
        <Card title="Pending approvals" right={<button className="link" onClick={() => go('leave')}>Open</button>}>
          <Table search={false} rows={[
            ...s.leaves.filter((l: Any) => l.status === 'Pending').map((l: Any) => ({ id: `l${l.id}`, kind: l.emergency ? 'Emergency leave' : 'Leave', who: emp(l.empId).name, what: `${l.type} · ${fmtD(l.from)}`, to: 'leave' })),
            ...s.expenses.filter((x: Any) => ['Submitted', 'Under Review'].includes(x.status)).map((x: Any) => ({ id: `e${x.id}`, kind: 'Expense', who: emp(x.empId).name, what: `${x.category} · ${inr(x.amount)}`, to: 'expenses' })),
            ...s.corrections.filter((c: Any) => c.status === 'Pending').map((c: Any) => ({ id: `c${c.id}`, kind: 'Attendance correction', who: emp(c.empId).name, what: `${c.type} · ${fmtD(c.date)}`, to: 'attendance' })),
          ]} cols={[{ h: 'Type', render: (r: Any) => <Badge tone={r.kind.startsWith('Emergency') ? 'bad' : 'warn'}>{r.kind}</Badge> }, { h: 'Employee', key: 'who' }, { h: 'Details', key: 'what' }]} onRow={(r: Any) => go(r.to)} />
        </Card>
        <Card title="Recent activity (audit log)" right={<button className="link" onClick={() => go('audit')}>All logs</button>}>
          <ul className="feed">{s.audit.slice(0, 7).map((a: Any, i: number) => <li key={i}><b>{a.who}</b> · {a.action} <span className="muted">– {a.target}</span><span className="small muted feed-t">{a.at.replace('T', ' ').slice(0, 16)}</span></li>)}</ul>
        </Card>
      </div>
    </Page>
  );
}
function payrollPreviewTotal(s: Any) {
  const run = s.payroll[nextPeriod()];
  if (run) return run.lines.reduce((a: number, l: Any) => a + l.net, 0);
  return s.employees.filter((e: Any) => e.status === 'Active').reduce((a: number, e: Any) => a + e.salary, 0);
}

// ============================ 1 · Employees ============================
const EMP_FIELDS = (s: Any) => [
  { k: 'name', label: 'Full name', req: true }, { k: 'mobile', label: 'Mobile', req: true }, { k: 'email', label: 'Email' },
  { k: 'dept', label: 'Department', type: 'select', num: true, options: s.departments.map((d: Any) => [d.id, d.name]) },
  { k: 'desig', label: 'Designation', type: 'select', num: true, options: s.designations.map((d: Any) => [d.id, d.name]) },
  { k: 'managerId', label: 'Reporting manager', type: 'select', num: true, options: s.employees.map((e: Any) => [e.id, `${e.name} (${e.code})`]) },
  { k: 'projectId', label: 'Project', type: 'select', num: true, options: s.projects.map((p: Any) => [p.id, p.name]) },
  { k: 'siteId', label: 'Site', type: 'select', num: true, options: s.sites.map((p: Any) => [p.id, p.name]) },
  { k: 'type', label: 'Employment type', type: 'select', options: ['Permanent', 'Contract', 'Part-time', 'Probation', 'Daily wage'] },
  { k: 'joining', label: 'Joining date', type: 'date' }, { k: 'salary', label: 'Monthly gross salary (₹)', type: 'number' },
  { k: 'shiftId', label: 'Shift / working hours', type: 'select', num: true, options: s.shifts.map((x: Any) => [x.id, `${x.name} ${x.start}–${x.end}`]) },
  { k: 'ruleId', label: 'Attendance & salary rule', type: 'select', num: true, options: s.rules.filter((r: Any) => r.status === 'Active').map((r: Any) => [r.id, `${r.name} v${r.version}`]) },
  { k: 'role', label: 'System role', type: 'select', options: s.roles },
  { k: 'emergency', label: 'Emergency contact' }, { k: 'status', label: 'Status', type: 'select', options: ['Active', 'Notice period', 'Inactive', 'Exited'] },
];
export function Employees() {
  const s = useStore();
  const [edit, setEdit] = useState<Any>(null);
  const [view, setView] = useState<Any>(null);
  const [imp, setImp] = useState<string | null>(null);
  function save() {
    if (!edit.name || !edit.mobile) return toast('Name and mobile are required', 'bad');
    update((st) => {
      if (edit.id) Object.assign(st.employees.find((e: Any) => e.id === edit.id), edit);
      else {
        const n = Math.max(...st.employees.map((e: Any) => Number(e.code.slice(4)))) + 1;
        st.employees.push({ status: 'Active', bank: { name: '', acc: '', ifsc: '' }, gpsConsent: false, weeklyOff: null, ...edit, id: nextId(), code: `SDI-${String(n).padStart(4, '0')}` });
      }
    }, { action: edit.id ? 'Employee updated' : 'Employee created', target: edit.name });
    toast(edit.id ? 'Employee updated' : 'Employee created – ID generated automatically'); setEdit(null);
  }
  function doImport() {
    const lines = (imp || '').trim().split('\n').filter(Boolean);
    let ok = 0;
    update((st) => {
      for (const ln of lines) {
        const [name, mobile, dep, des, salary] = ln.split(/\t|,/).map((x) => x.trim());
        if (!name || !mobile || name.toLowerCase() === 'name') continue;
        const n = Math.max(...st.employees.map((e: Any) => Number(e.code.slice(4)))) + 1;
        st.employees.push({ id: nextId(), code: `SDI-${String(n).padStart(4, '0')}`, name, mobile, dept: (st.departments.find((d: Any) => d.name === dep) || st.departments[0]).id,
          desig: (st.designations.find((d: Any) => d.name === des) || st.designations[0]).id, salary: Number(salary) || 0, shiftId: 1, ruleId: 1, role: 'Employee', status: 'Active',
          type: 'Permanent', joining: todayStr(), bank: {}, gpsConsent: false, weeklyOff: null });
        ok += 1;
      }
    }, { action: 'Bulk import', target: `${lines.length} rows` });
    toast(`${ok} employees imported`); setImp(null);
  }
  const csv = () => ['Code\tName\tDepartment\tDesignation\tMobile\tProject\tSalary\tStatus', ...s.employees.map((e: Any) => [e.code, e.name, deptName(e.dept), desigName(e.desig), e.mobile, projName(e.projectId), e.salary, e.status].join('\t'))].join('\n');
  return (
    <Page title="Employee Management" sub="Module 1 · master profiles, automatic IDs, bulk import/export, self-service access"
      actions={<><button className="btn" onClick={() => setImp('Name,Mobile,Department,Designation,Salary\n')}><Upload size={16} />Bulk import</button>
        <button className="btn" onClick={() => copyText(csv())}><Download size={16} />Export</button>
        <button className="btn primary" onClick={() => setEdit({ type: 'Permanent', shiftId: 1, ruleId: 1, role: 'Employee', joining: todayStr() })}><Plus size={16} />Add employee</button></>}>
      <Card pad={false}><div className="pad">
        <Table rows={s.employees} onRow={setView} filters={[{ key: 'd', label: 'Department', get: (e: Any) => deptName(e.dept) }, { key: 's', label: 'Status', get: (e: Any) => e.status }, { key: 't', label: 'Type', get: (e: Any) => e.type }]}
          cols={[
            { h: 'Employee', text: (e: Any) => e.name, render: (e: Any) => <div className="who"><span className="av">{e.name.split(' ').map((x: string) => x[0]).join('')}</span><div><b>{e.name}</b><div className="small muted">{e.code}</div></div></div> },
            { h: 'Department', text: (e: Any) => deptName(e.dept) }, { h: 'Designation', text: (e: Any) => desigName(e.desig) },
            { h: 'Project / Site', text: (e: Any) => projName(e.projectId) }, { h: 'Working hours', text: (e: Any) => { const sh = shiftFor(e); return `${sh.start}–${sh.end}`; } },
            { h: 'Salary', right: true, text: (e: Any) => inr(e.salary), sort: (e: Any) => e.salary }, { h: 'Status', render: (e: Any) => <Badge>{e.status}</Badge>, text: (e: Any) => e.status },
          ]} />
      </div></Card>
      {view && <Modal title={`${view.name} · ${view.code}`} onClose={() => setView(null)} wide footer={<><button className="btn" onClick={() => { go('attendance'); }}>Attendance</button><button className="btn primary" onClick={() => { setEdit({ ...view }); setView(null); }}>Edit</button></>}>
        <div className="grid g3 tight">
          <Info k="Department" v={deptName(view.dept)} /><Info k="Designation" v={desigName(view.desig)} /><Info k="Reporting manager" v={view.managerId ? emp(view.managerId).name : '—'} />
          <Info k="Project" v={projName(view.projectId)} /><Info k="Site" v={siteName(view.siteId)} /><Info k="Employment type" v={view.type} />
          <Info k="Joining date" v={fmtD(view.joining)} /><Info k="Mobile" v={view.mobile} /><Info k="Email" v={view.email} />
          <Info k="Shift" v={`${shiftFor(view).name} ${shiftFor(view).start}–${shiftFor(view).end}`} /><Info k="Rule" v={`${ruleFor(view).name} v${ruleFor(view).version}`} /><Info k="Gross salary" v={inr(view.salary)} />
          <Info k="Bank" v={`${view.bank?.name || '—'} ${view.bank?.acc || ''}`} /><Info k="Emergency contact" v={view.emergency} /><Info k="GPS consent" v={view.gpsConsent ? 'Given' : 'Not given'} />
        </div>
        <h3 className="mt">Assets</h3>
        <p className="small">{s.assets.filter((a: Any) => a.empId === view.id).map((a: Any) => `${a.name} (${a.code})`).join(', ') || 'None'}</p>
        <h3 className="mt">Documents</h3>
        <p className="small">{s.docs.filter((d: Any) => d.empId === view.id).map((d: Any) => `${d.name}${d.verified ? ' ✓' : ' (pending verification)'}`).join(', ') || 'None uploaded'}</p>
      </Modal>}
      {edit && <Modal title={edit.id ? `Edit ${edit.code}` : 'New employee'} onClose={() => setEdit(null)} wide footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
        {!edit.id && <p className="small muted">Employee ID (SDI-xxxx) is generated automatically on save.</p>}
        <Form fields={EMP_FIELDS(s)} value={edit} onChange={setEdit} cols={3} />
      </Modal>}
      {imp !== null && <Modal title="Bulk import employees" onClose={() => setImp(null)} footer={<button className="btn primary" onClick={doImport}>Import</button>}>
        <p className="small muted">Paste rows from Excel (Name, Mobile, Department, Designation, Salary). The final system also accepts .xlsx upload.</p>
        <textarea className="inp mono" rows={8} value={imp} onChange={(e) => setImp(e.target.value)} />
      </Modal>}
    </Page>
  );
}
export const Info = ({ k, v }: Any) => <div className="kv"><span className="small muted">{k}</span><b>{v || '—'}</b></div>;

// ============================ 2 · Organisation ============================
export function Organisation() {
  const s = useStore();
  const [tab, setTab] = useState('tree');
  const [name, setName] = useState('');
  const top = s.employees.filter((e: Any) => !e.managerId);
  const Node = ({ e }: Any) => {
    const kids = s.employees.filter((x: Any) => x.managerId === e.id);
    return <li><span className="node"><b>{e.name}</b><span className="small muted">{desigName(e.desig)}</span></span>{kids.length > 0 && <ul>{kids.map((k: Any) => <Node key={k.id} e={k} />)}</ul>}</li>;
  };
  const add = (key: string) => {
    if (!name.trim()) return;
    update((st) => { st[key].push({ id: nextId(), name: name.trim() }); }, { action: `${key === 'departments' ? 'Department' : 'Designation'} created`, target: name });
    setName(''); toast('Saved');
  };
  return (
    <Page title="Company & Organisation" sub="Module 2 · company → project → site → department → designation, reporting lines and transfers">
      <Tabs value={tab} onChange={setTab} tabs={[['tree', 'Reporting hierarchy'], ['departments', 'Departments'], ['designations', 'Designations'], ['company', 'Company']]} />
      {tab === 'tree' && <Card><ul className="tree"><li><span className="node root"><Building2 size={16} /><b>{s.company.name}</b></span><ul>{top.map((e: Any) => <Node key={e.id} e={e} />)}</ul></li></ul></Card>}
      {(tab === 'departments' || tab === 'designations') && <Card>
        <div className="row mb"><input className="inp" style={{ maxWidth: 320 }} placeholder={`New ${tab === 'departments' ? 'department' : 'designation'}`} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary" onClick={() => add(tab)}><Plus size={16} />Add</button></div>
        <Table rows={s[tab]} cols={[{ h: 'Name', key: 'name' }, ...(tab === 'departments' ? [{ h: 'Head', text: (d: Any) => (d.headId ? emp(d.headId).name : '—') }] : []),
          { h: 'Employees', right: true, text: (d: Any) => s.employees.filter((e: Any) => (tab === 'departments' ? e.dept : e.desig) === d.id).length }]} />
      </Card>}
      {tab === 'company' && <Card><div className="grid g3 tight"><Info k="Company" v={s.company.name} /><Info k="Tagline" v={s.company.tagline} /><Info k="Projects" v={s.projects.length} /><Info k="Sites" v={s.sites.length} /><Info k="Departments" v={s.departments.length} /><Info k="Designations" v={s.designations.length} /></div>
        <p className="small muted mt">Logo, name and tagline are edited in Branding & Theme Builder.</p></Card>}
    </Page>
  );
}

// ============================ 3 · Projects & Sites ============================
export function Projects() {
  const s = useStore();
  const [edit, setEdit] = useState<Any>(null);
  const [site, setSite] = useState<Any>(null);
  const today = todayStr();
  return (
    <Page title="Projects, Sites & Workforce Deployment" sub="Module 3 · site-wise deployment, project attendance and expenses"
      actions={<><button className="btn" onClick={() => setSite({ radius: 200 })}><MapPin size={16} />Add site</button><button className="btn primary" onClick={() => setEdit({ status: 'Active', type: 'Residential' })}><Plus size={16} />Add project</button></>}>
      <div className="grid g2">
        {s.projects.map((p: Any) => {
          const team = s.employees.filter((e: Any) => e.projectId === p.id);
          const here = team.filter((e: Any) => s.attendance.some((a: Any) => a.empId === e.id && a.date === today)).length;
          const spent = s.expenses.filter((x: Any) => x.projectId === p.id && ['Approved', 'Paid'].includes(x.status)).reduce((a: number, x: Any) => a + x.approved, 0);
          return (
            <Card key={p.id} title={p.name} right={<Badge>{p.status}</Badge>}>
              <p className="small muted">{p.type} · {p.location} · Budget {inr(p.budget)}</p>
              <div className="grid g3 tight mt"><Info k="Deployed" v={team.length} /><Info k="On site today" v={here} /><Info k="Approved expenses" v={inr(spent)} /></div>
              <p className="small mt"><b>Sites:</b> {s.sites.filter((x: Any) => x.projectId === p.id).map((x: Any) => `${x.name} (${x.radius} m geofence)`).join(', ') || '—'}</p>
              <p className="small"><b>Team:</b> {team.map((e: Any) => e.name).join(', ') || '—'}</p>
              <div className="row mt"><button className="btn sm" onClick={() => setEdit({ ...p })}>Edit</button></div>
            </Card>
          );
        })}
      </div>
      {edit && <Modal title={edit.id ? 'Edit project' : 'New project'} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={() => {
        if (!edit.name) return toast('Name required', 'bad');
        update((st) => { if (edit.id) Object.assign(st.projects.find((p: Any) => p.id === edit.id), edit); else st.projects.push({ ...edit, id: nextId() }); }, { action: 'Project saved', target: edit.name });
        setEdit(null); toast('Project saved');
      }}>Save</button>}><Form value={edit} onChange={setEdit} fields={[{ k: 'name', label: 'Project name', req: true }, { k: 'location', label: 'Location' }, { k: 'type', label: 'Type', type: 'select', options: ['Residential', 'Commercial', 'Industrial', 'Infrastructure'] },
        { k: 'status', label: 'Status', type: 'select', options: ['Planning', 'Active', 'On hold', 'Completed'] }, { k: 'budget', label: 'Budget (₹)', type: 'number' }]} /></Modal>}
      {site && <Modal title="New site" onClose={() => setSite(null)} footer={<button className="btn primary" onClick={() => {
        if (!site.name || !site.lat) return toast('Name and coordinates required', 'bad');
        update((st) => { st.sites.push({ ...site, id: nextId() }); }, { action: 'Site created', target: site.name }); setSite(null); toast('Site saved with geofence');
      }}>Save</button>}><Form value={site} onChange={setSite} fields={[{ k: 'name', label: 'Site name', req: true }, { k: 'projectId', label: 'Project', type: 'select', num: true, options: s.projects.map((p: Any) => [p.id, p.name]) },
        { k: 'lat', label: 'Latitude', type: 'number', step: 'any', req: true }, { k: 'lng', label: 'Longitude', type: 'number', step: 'any', req: true }, { k: 'radius', label: 'Geofence radius (m)', type: 'number' }]} /></Modal>}
    </Page>
  );
}

// ============================ 6 · Shifts & roster ============================
export function Shifts() {
  const s = useStore();
  const [edit, setEdit] = useState<Any>(null);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const week = Array.from({ length: 7 }, (_, i) => addDays(todayStr(), i));
  return (
    <Page title="Working Hours, Shifts & Duty Roster" sub="Module 6 · every employee can have different hours – no fixed 8-hour rule"
      actions={<button className="btn primary" onClick={() => setEdit({ type: 'Custom', start: '09:00', end: '18:00', breakMin: 30, grace: 10, weeklyOff: [0] })}><Plus size={16} />New shift</button>}>
      <Card title="Shifts">
        <Table search={false} rows={s.shifts} onRow={(r: Any) => setEdit({ ...r })} cols={[{ h: 'Shift', key: 'name' }, { h: 'Type', key: 'type' }, { h: 'Timing', text: (x: Any) => `${x.start} – ${x.end}` },
          { h: 'Net hours', right: true, text: (x: Any) => (((toMin(x.end) - toMin(x.start) + 1440) % 1440 - x.breakMin) / 60).toFixed(2) }, { h: 'Break', right: true, text: (x: Any) => `${x.breakMin} min` },
          { h: 'Grace', right: true, text: (x: Any) => `${x.grace} min` }, { h: 'Weekly off', text: (x: Any) => x.weeklyOff.map((d: number) => days[d]).join(', ') },
          { h: 'Employees', right: true, text: (x: Any) => s.employees.filter((e: Any) => e.shiftId === x.id).length }]} />
      </Card>
      <Card title="Duty roster – next 7 days">
        <div className="table-wrap"><table className="t roster"><thead><tr><th>Employee</th>{week.map((d) => <th key={d}>{days[new Date(d + 'T00:00:00Z').getUTCDay()]} {d.slice(8)}</th>)}</tr></thead>
          <tbody>{s.employees.filter((e: Any) => e.status === 'Active').map((e: Any) => { const sh = shiftFor(e); return (
            <tr key={e.id}><td><b>{e.name}</b><div className="small muted">{sh.name}</div></td>{week.map((d) => { const off = (e.weeklyOff || sh.weeklyOff).includes(new Date(d + 'T00:00:00Z').getUTCDay()); const hol = s.holidays.find((h: Any) => h.date === d);
              return <td key={d} className={off || hol ? 'off' : ''}>{hol ? 'Holiday' : off ? 'Off' : `${sh.start}–${sh.end}`}</td>; })}</tr>); })}</tbody></table></div>
      </Card>
      {edit && <Modal title={edit.id ? 'Edit shift' : 'New shift'} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={() => {
        if (!edit.name) return toast('Name required', 'bad');
        update((st) => { if (edit.id) Object.assign(st.shifts.find((x: Any) => x.id === edit.id), edit); else st.shifts.push({ ...edit, id: nextId() }); }, { action: 'Shift saved', target: edit.name });
        setEdit(null); toast('Shift saved');
      }}>Save</button>}>
        <Form value={edit} onChange={setEdit} fields={[{ k: 'name', label: 'Shift name', req: true }, { k: 'type', label: 'Type', type: 'select', options: ['General', 'Morning', 'Evening', 'Night', 'Site duty', 'Field duty', 'Custom'] },
          { k: 'start', label: 'Start', type: 'time' }, { k: 'end', label: 'End', type: 'time' }, { k: 'breakMin', label: 'Break (min)', type: 'number' }, { k: 'grace', label: 'Grace (min)', type: 'number' }]} />
        <label className="lbl">Weekly off days</label>
        <div className="chips">{days.map((d, i) => <button key={d} className={`chip ${edit.weeklyOff.includes(i) ? 'on' : ''}`} onClick={() => setEdit({ ...edit, weeklyOff: edit.weeklyOff.includes(i) ? edit.weeklyOff.filter((x: number) => x !== i) : [...edit.weeklyOff, i] })}>{d}</button>)}</div>
      </Modal>}
    </Page>
  );
}

// ============================ 7 · Rules engine ============================
const RULE_FIELDS = [
  { k: 'name', label: 'Rule name', req: true }, { k: 'effectiveFrom', label: 'Effective from', type: 'date', req: true }, { k: 'scope', label: 'Applies to (scope)' },
  { k: 'dailyMin', label: 'Daily required (min)', type: 'number', hint: 'e.g. 480 = 8h, 240 = 4h' }, { k: 'weeklyMin', label: 'Weekly required (min)', type: 'number' }, { k: 'monthlyMin', label: 'Monthly required (min, 0 = none)', type: 'number' },
  { k: 'fullDayMin', label: 'Full day if worked ≥ (min)', type: 'number' }, { k: 'halfDayMin', label: 'Half day if worked ≥ (min)', type: 'number', hint: 'Below = short hours (LOP)' },
  { k: 'lateFree', label: 'Free late marks / month', type: 'number' }, { k: 'latePenalty', label: 'Extra late mark', type: 'select', options: [['half_day', 'Half-day deduction'], ['amount', 'Fixed amount'], ['none', 'No deduction']] },
  { k: 'latePenaltyAmount', label: 'Amount per extra late (₹)', type: 'number' }, { k: 'earlyFree', label: 'Free early exits / month', type: 'number' },
  { k: 'otEligible', label: 'Overtime eligible', type: 'check' }, { k: 'otAfterMin', label: 'Overtime after (min)', type: 'number' }, { k: 'otRate', label: 'Overtime rate (× hourly)', type: 'number', step: '0.25' },
  { k: 'missingPunch', label: 'Missing punch', type: 'select', options: [['flag', 'Flag for correction – no deduction'], ['half_day', 'Half day after 3 days']] }, { k: 'holidayDutyRate', label: 'Holiday duty pay (×)', type: 'number', step: '0.5' },
];
export function Rules() {
  const s = useStore();
  const [edit, setEdit] = useState<Any>(null);
  const [prev, setPrev] = useState<Any>({ worked: 7.5, late: 4 });
  const role = s.session.adminRole;
  function submit(r: Any) {
    update((st) => {
      if (r.id && st.rules.find((x: Any) => x.id === r.id).status !== 'Active') Object.assign(st.rules.find((x: Any) => x.id === r.id), r);
      else st.rules.push({ ...r, id: nextId(), version: (r.version || 0) + (r.id ? 1 : 1), status: 'Pending approval', approvedBy: '', baseId: r.id || null,
        history: [...(r.history || []), { v: (r.version || 0) + 1, at: todayStr(), text: `New version submitted by ${role}` }] });
    }, { action: 'Rule version submitted for approval', target: r.name });
    setEdit(null); toast('Submitted for approval – current version stays active until approved');
  }
  function approve(r: Any) {
    if (role !== 'Super Admin') return toast('Only Super Admin can approve salary/attendance rules', 'bad');
    update((st) => {
      const x = st.rules.find((y: Any) => y.id === r.id);
      x.status = 'Active'; x.approvedBy = 'Rajesh Shah (Director)'; x.history.push({ v: x.version, at: todayStr(), text: 'Approved & scheduled' });
      const base = st.rules.find((y: Any) => y.id === x.baseId) || st.rules.find((y: Any) => y.id !== x.id && y.status === 'Active' && y.name === x.name.replace(' (proposed)', ''));
      if (base) { base.status = 'Superseded'; st.employees.filter((e: Any) => e.ruleId === base.id).forEach((e: Any) => { e.ruleId = x.id; }); x.name = base.name; }
    }, { action: 'Rule approved', target: r.name });
    toast('Rule approved – applies from its effective date; locked payrolls are not changed');
  }
  const pr = edit || s.rules[0];
  const w = prev.worked * 60;
  const res = w >= pr.fullDayMin ? 'Full day (100%)' : w >= pr.halfDayMin ? 'Half day (50%)' : 'Short hours – loss of pay';
  const lateExtra = Math.max(0, prev.late - pr.lateFree);
  return (
    <Page title="Attendance Conditions & Rules Engine" sub="Module 7 · versioned, effective-dated rules with preview and Super Admin approval"
      actions={<button className="btn primary" onClick={() => setEdit({ ...s.rules[0], id: undefined, name: 'New rule', version: 0, history: [], effectiveFrom: addDays(todayStr(), 1) })}><Plus size={16} />New rule</button>}>
      <div className="grid g2">
        <Card title="Rules & versions">
          <Table search={false} rows={s.rules} onRow={(r: Any) => setEdit({ ...r })} cols={[{ h: 'Rule', render: (r: Any) => <div style={{ minWidth: 190 }}><b>{r.name}</b><div className="small muted">{r.scope}</div></div>, text: (r: Any) => r.name },
            { h: 'Ver.', right: true, key: 'version' }, { h: 'Full / half', text: (r: Any) => `${(r.fullDayMin / 60).toFixed(1)}h / ${(r.halfDayMin / 60).toFixed(1)}h` },
            { h: 'Effective', text: (r: Any) => fmtD(r.effectiveFrom) }, { h: 'Status', render: (r: Any) => <Badge>{r.status}</Badge>, text: (r: Any) => r.status },
            { h: '', nosort: true, render: (r: Any) => r.status === 'Pending approval' ? <button className="btn sm ok" onClick={(e) => { e.stopPropagation(); approve(r); }}>Approve</button> : null }]} />
        </Card>
        <Card title={`Calculation preview – ${pr.name}`}>
          <div className="form g2"><div className="field"><label className="lbl">Hours worked in a day</label><input className="inp" type="number" step="0.25" value={prev.worked} onChange={(e) => setPrev({ ...prev, worked: Number(e.target.value) })} /></div>
            <div className="field"><label className="lbl">Late marks this month</label><input className="inp" type="number" value={prev.late} onChange={(e) => setPrev({ ...prev, late: Number(e.target.value) })} /></div></div>
          <div className="result"><span className="small muted">Day result</span><b>{res}</b>
            <span className="small">{prev.worked}h vs full ≥ {(pr.fullDayMin / 60).toFixed(2)}h, half ≥ {(pr.halfDayMin / 60).toFixed(2)}h</span></div>
          <div className="result"><span className="small muted">Late rule</span><b>{lateExtra === 0 ? 'No deduction' : pr.latePenalty === 'amount' ? `${lateExtra} × ₹${pr.latePenaltyAmount} = ₹${lateExtra * pr.latePenaltyAmount}` : pr.latePenalty === 'none' ? 'No deduction (exception)' : `${lateExtra} × half-day deduction`}</b>
            <span className="small">{prev.late} late marks, {pr.lateFree} free</span></div>
          {pr.otEligible && <div className="result"><span className="small muted">Overtime</span><b>{w > pr.otAfterMin ? `${((w - pr.otAfterMin) / 60).toFixed(2)}h × ${pr.otRate}` : 'None'}</b></div>}
          <h3 className="mt">Version history</h3>
          <ul className="feed">{(pr.history || []).map((h: Any, i: number) => <li key={i}><b>v{h.v}</b> · {h.text}<span className="small muted feed-t">{h.at}</span></li>)}</ul>
        </Card>
      </div>
      {edit && <Modal title={edit.id ? `${edit.name} (v${edit.version})` : 'New rule'} wide onClose={() => setEdit(null)}
        footer={<><span className="small muted grow">Saving creates a new version that needs Super Admin approval. Finalised payroll is never changed retroactively.</span><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={() => submit(edit)}>Submit new version</button></>}>
        <Form value={edit} onChange={setEdit} fields={RULE_FIELDS} cols={3} />
      </Modal>}
    </Page>
  );
}

// ============================ 4 · Attendance ============================
export function Attendance() {
  const s = useStore();
  const [tab, setTab] = useState('daily');
  const [date, setDate] = useState(todayStr());
  const [empId, setEmpId] = useState(6);
  const active = s.employees.filter((e: Any) => e.status === 'Active');
  const rows = active.map((e: Any) => { const a = s.attendance.find((x: Any) => x.empId === e.id && x.date === date); return { id: e.id, e, a, st: dayStatus(e, date) }; });
  const e = emp(empId);
  const period = date.slice(0, 7);
  const cal = monthDays(period).map((d) => ({ d, ...dayStatus(e, d) }));
  const lead = new Date(cal[0].d + 'T00:00:00Z').getUTCDay();
  function decide(c: Any, ok: boolean) {
    update((st) => {
      const x = st.corrections.find((y: Any) => y.id === c.id); x.status = ok ? 'Approved' : 'Rejected';
      if (ok && c.type === 'Missed punch-out') { const a = st.attendance.find((y: Any) => y.empId === c.empId && y.date === c.date); if (a) a.outMin = toMin(c.requested); }
      notify(c.empId, `Attendance correction ${ok ? 'approved' : 'rejected'}`, `${c.type} on ${c.date}`);
    }, { action: `Correction ${ok ? 'approved' : 'rejected'}`, target: `${emp(c.empId).name} ${c.date}` });
    toast(ok ? 'Correction approved – attendance updated' : 'Correction rejected');
  }
  return (
    <Page title="Attendance Management" sub="Module 4 · GPS punch, selfie verification, geofence, server time, corrections and audit trail"
      actions={<><input type="date" className="inp" value={date} onChange={(ev) => setDate(ev.target.value)} /><button className="btn" onClick={() => copyText(['Code\tName\tIn\tOut\tStatus', ...rows.map((r: Any) => [r.e.code, r.e.name, r.a ? fromMin(r.a.inMin) : '', r.a?.outMin ? fromMin(r.a.outMin) : '', r.st.status].join('\t'))].join('\n'))}><Download size={16} />Export</button></>}>
      <Tabs value={tab} onChange={setTab} tabs={[['daily', 'Daily register'], ['calendar', 'Employee calendar'], ['corr', `Correction requests (${s.corrections.filter((c: Any) => c.status === 'Pending').length})`]]} />
      {tab === 'daily' && <Card pad={false}><div className="pad"><Table rows={rows} onRow={(r: Any) => { setEmpId(r.id); setTab('calendar'); }}
        filters={[{ key: 'st', label: 'Status', get: (r: Any) => r.st.status }, { key: 'd', label: 'Department', get: (r: Any) => deptName(r.e.dept) }]}
        cols={[{ h: 'Employee', text: (r: Any) => r.e.name, render: (r: Any) => <><b>{r.e.name}</b><div className="small muted">{r.e.code} · {shiftFor(r.e).name}</div></> },
          { h: 'In', text: (r: Any) => (r.a ? fromMin(r.a.inMin) : '—') }, { h: 'Out', text: (r: Any) => (r.a?.outMin != null ? fromMin(r.a.outMin) : r.a ? 'Working' : '—') },
          { h: 'Site / geofence', render: (r: Any) => (r.a ? <span className="small">{siteName(r.a.siteId)} {r.a.inGeofence ? <Badge tone="ok">Inside</Badge> : <Badge tone="bad">Outside</Badge>}</span> : '—'), text: (r: Any) => siteName(r.a?.siteId) },
          { h: 'GPS ±m', right: true, text: (r: Any) => (r.a ? r.a.accuracy : '—') }, { h: 'Selfie', text: (r: Any) => (r.a ? (r.a.selfie ? 'Verified' : 'Not required') : '—') },
          { h: 'Status', render: (r: Any) => <Badge>{r.st.status}</Badge>, text: (r: Any) => r.st.status }]} /></div></Card>}
      {tab === 'calendar' && <Card title={`${e.name} · ${period}`} right={<select className="inp sm" value={empId} onChange={(ev) => setEmpId(Number(ev.target.value))}>{active.map((x: Any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}>
        <p className="small muted">Rule: {ruleFor(e).name} v{ruleFor(e).version} · Shift {shiftFor(e).start}–{shiftFor(e).end}. Approved leave shows as Leave, never Absent.</p>
        <div className="cal">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="dow">{d}</div>)}
          {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
          {cal.map((c: Any) => <div key={c.d} className={`cell ${['Holiday', 'Weekly off'].includes(c.status) ? 'off' : ''} ${c.d === todayStr() ? 'today' : ''}`} title={c.rule || c.note || ''}>
            <span className="num-d">{Number(c.d.slice(8))}</span><Badge>{c.status}</Badge>
            {c.a && <span className="small muted">{fromMin(c.a.inMin)}{c.a.outMin != null ? `–${fromMin(c.a.outMin)}` : ''}</span>}{c.permission && <span className="small">Permission ✓</span>}
          </div>)}</div>
      </Card>}
      {tab === 'corr' && <Card><Table rows={s.corrections} cols={[{ h: 'Employee', text: (c: Any) => emp(c.empId).name }, { h: 'Date', text: (c: Any) => fmtD(c.date) }, { h: 'Request', text: (c: Any) => `${c.type}: ${c.requested}` },
        { h: 'Reason', key: 'reason' }, { h: 'Status', render: (c: Any) => <Badge>{c.status}</Badge>, text: (c: Any) => c.status },
        { h: '', nosort: true, render: (c: Any) => c.status === 'Pending' && <div className="row"><button className="btn sm ok" onClick={() => decide(c, true)}><CheckCircle2 size={14} />Approve</button><button className="btn sm bad" onClick={() => decide(c, false)}>Reject</button></div> }]} /></Card>}
    </Page>
  );
}
export { GitBranch, Play };
