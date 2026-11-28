import React, { useState } from 'react';
import { Plus, Upload, CheckCircle2, Wallet, FileText, Image as ImageIcon, Play, Star, Megaphone, Copy, RotateCcw, Database, KeyRound, ShieldCheck, Moon, Sun } from 'lucide-react';
import { useStore, update, emp, deptName, desigName, projName, siteName, todayStr, nextId, inr, fmtD, notify, currentActor, resetAll, Any } from './store';
import { Page, Card, Badge, Table, Modal, Form, Tabs, Bars, toast, playSound, readFile, copyText } from './ui';
import { PERMS, payrollFor, nextPeriod, dayStatus } from './engine';
import { Info } from './admin1';

const STATUS = ['Draft', 'Submitted', 'Under Review', 'Approved', 'Rejected', 'Payment Processing', 'Paid'];

// ============================ 16–18 · Expenses ============================
export function Expenses() {
  const s = useStore();
  const [open, setOpen] = useState<Any>(null);
  const [form, setForm] = useState<Any>({});
  const [bill, setBill] = useState<Any>(null);
  const role = s.session.adminRole;
  function decide(x: Any, kind: string) {
    if (!['Super Admin', 'Accountant', 'HR Manager', 'Department Head', 'Site Manager'].includes(role)) return toast('Not permitted', 'bad');
    if (kind === 'reject' && !form.note) return toast('Give a reason for rejection', 'bad');
    if (kind === 'approve' && (form.verified === '' || form.verified == null)) return toast('Enter the verified amount', 'bad');
    if (kind === 'approve' && Number(form.verified) > x.amount) return toast('Verified amount cannot exceed claimed amount', 'bad');
    update((st) => {
      const e = st.expenses.find((y: Any) => y.id === x.id);
      if (kind === 'review') { e.status = 'Under Review'; e.history.push(`More information requested by ${currentActor()}: ${form.note || ''}`); }
      if (kind === 'reject') { e.status = 'Rejected'; e.approved = 0; e.history.push(`Rejected by ${currentActor()} – ${form.note}`); }
      if (kind === 'approve') { e.status = 'Approved'; e.approved = Number(form.verified); e.payViaPayroll = !!form.viaPayroll; e.history.push(`Approved ${inr(e.approved)} by ${currentActor()}${form.note ? ` – ${form.note}` : ''}${e.payViaPayroll ? ' · to be paid with salary' : ''}`); }
      notify(e.empId, `Expense ${e.no} ${e.status}`, e.history[e.history.length - 1]);
    }, { action: `Expense ${kind}`, target: x.no });
    setOpen(null); setForm({}); toast(`Claim ${kind === 'approve' ? 'approved' : kind === 'reject' ? 'rejected' : 'sent back for information'} – employee notified`);
  }
  return (
    <Page title="Expense Claims & Work Logs" sub="Modules 16–17 · employee claims with bill photos/PDFs, project & site tagging, verified amounts">
      <div className="kpis k4">{['Submitted', 'Under Review', 'Approved', 'Paid'].map((st) => <div className="kpi" key={st}><b>{inr(s.expenses.filter((x: Any) => x.status === st).reduce((a: number, x: Any) => a + (st === 'Approved' || st === 'Paid' ? x.approved : x.amount), 0))}</b>
        <span className="small muted">{st} ({s.expenses.filter((x: Any) => x.status === st).length})</span></div>)}</div>
      <Card pad={false}><div className="pad"><Table rows={s.expenses.filter((x: Any) => x.status !== 'Draft')} onRow={(x: Any) => { setOpen(x); setForm({ verified: x.amount }); }}
        filters={[{ key: 's', label: 'Status', get: (x: Any) => x.status }, { key: 'c', label: 'Category', get: (x: Any) => x.category }, { key: 'p', label: 'Project', get: (x: Any) => projName(x.projectId) }]} cols={[
          { h: 'Claim', key: 'no' }, { h: 'Employee', text: (x: Any) => emp(x.empId).name }, { h: 'Date', text: (x: Any) => fmtD(x.date) }, { h: 'Category', key: 'category' },
          { h: 'Project / site', text: (x: Any) => `${projName(x.projectId)}${x.siteId ? ` · ${siteName(x.siteId)}` : ''}` }, { h: 'Claimed', right: true, text: (x: Any) => inr(x.amount), sort: (x: Any) => x.amount },
          { h: 'Approved', right: true, text: (x: Any) => (x.approved == null ? '—' : inr(x.approved)) }, { h: 'Bills', right: true, text: (x: Any) => x.bills.length }, { h: 'Status', render: (x: Any) => <Badge>{x.status}</Badge>, text: (x: Any) => x.status }]} /></div></Card>
      <Card title="Work logs">
        <Table search={false} rows={s.workLogs} cols={[{ h: 'Date', text: (w: Any) => fmtD(w.date) }, { h: 'Employee', text: (w: Any) => emp(w.empId).name }, { h: 'Activity', key: 'kind' }, { h: 'Project', text: (w: Any) => projName(w.projectId) }, { h: 'Hours', right: true, key: 'hours' }, { h: 'Details', key: 'text' }]} />
      </Card>
      {open && <Modal title={`${open.no} · ${emp(open.empId).name}`} wide onClose={() => setOpen(null)} footer={['Submitted', 'Under Review'].includes(open.status) ? <>
        <button className="btn" onClick={() => decide(open, 'review')}>Request information</button><button className="btn bad" onClick={() => decide(open, 'reject')}>Reject</button><button className="btn ok" onClick={() => decide(open, 'approve')}><CheckCircle2 size={16} />Approve verified amount</button></> : null}>
        <div className="grid g3 tight"><Info k="Category" v={open.category} /><Info k="Claimed" v={inr(open.amount)} /><Info k="Approved" v={open.approved == null ? '—' : inr(open.approved)} />
          <Info k="Project" v={projName(open.projectId)} /><Info k="Site" v={siteName(open.siteId)} /><Info k="Status" v={open.status} /><Info k="Purpose" v={open.purpose} />
          {open.payment && <Info k="Payment" v={`${open.payment.method} ${open.payment.ref} · ${fmtD(open.payment.date)}`} />}</div>
        <h3 className="mt">Bills & receipts</h3>
        <div className="files">{open.bills.length ? open.bills.map((b: Any, i: number) => <button key={i} className="file" onClick={() => setBill(b)}>{b.type === 'pdf' ? <FileText size={20} /> : <ImageIcon size={20} />}<span>{b.name}</span><span className="small muted">{Math.round(b.size / 1024)} KB · original kept</span></button>) : <p className="small muted">No bill attached</p>}</div>
        {['Submitted', 'Under Review'].includes(open.status) && <><h3 className="mt">Decision</h3><Form value={form} onChange={setForm} fields={[{ k: 'verified', label: 'Verified amount (₹)', type: 'number' }, { k: 'note', label: 'Reason / note' }, { k: 'viaPayroll', label: 'Pay with next salary instead of separate payment', type: 'check' }]} /></>}
        <h3 className="mt">History</h3><ul className="feed">{open.history.map((h: string, i: number) => <li key={i}>{h}</li>)}</ul>
      </Modal>}
      {bill && <Modal title={bill.name} onClose={() => setBill(null)}>{bill.data && bill.type === 'image' ? <img src={bill.data} alt={bill.name} className="bill-img" /> :
        <div className="bill-ph">{bill.type === 'pdf' ? <FileText size={48} /> : <ImageIcon size={48} />}<p>Original {bill.type === 'pdf' ? 'PDF invoice' : 'bill photo'} stored securely.</p><p className="small muted">Authorised Admin / Accountant can preview and download the original file in the live system (downloads are disabled inside this preview).</p></div>}</Modal>}
    </Page>
  );
}

// ============================ 18 · Reimbursements & ledgers ============================
export function Reimburse() {
  const s = useStore();
  const [pay, setPay] = useState<Any>(null);
  const payable = s.expenses.filter((x: Any) => ['Approved', 'Payment Processing'].includes(x.status) && !x.payViaPayroll);
  function record() {
    if (!pay.ref || !pay.method) return toast('Payment method and transaction reference are required', 'bad');
    if (s.expenses.some((x: Any) => x.payment && x.payment.ref.toLowerCase() === pay.ref.toLowerCase())) return toast('Duplicate transaction reference – this payment is already recorded', 'bad');
    update((st) => { const e = st.expenses.find((y: Any) => y.id === pay.id); if (e.status === 'Paid') return; e.status = 'Paid'; e.payment = { date: pay.date, method: pay.method, ref: pay.ref, by: currentActor() };
      e.history.push(`Paid ${inr(e.approved)} via ${pay.method} ${pay.ref}`); notify(e.empId, `Reimbursement paid – ${e.no}`, `${inr(e.approved)} via ${pay.method} (${pay.ref})`); }, { action: 'Reimbursement paid', target: `${pay.no} · ${pay.ref}` });
    setPay(null); toast('Payment recorded – ledger updated');
  }
  return (
    <Page title="Reimbursement Payments" sub="Module 18 · submitted, approved, payable and paid amounts kept separate; duplicate payments blocked">
      <Card title={`Payable now (${payable.length})`}>
        <Table search={false} rows={payable} empty="Nothing to pay – all approved claims are settled" cols={[{ h: 'Claim', key: 'no' }, { h: 'Employee', text: (x: Any) => emp(x.empId).name }, { h: 'Approved', right: true, text: (x: Any) => inr(x.approved) },
          { h: 'Bank', text: (x: Any) => `${emp(x.empId).bank?.name || ''} ${emp(x.empId).bank?.acc || ''}` }, { h: '', nosort: true, render: (x: Any) => <button className="btn sm primary" onClick={() => setPay({ id: x.id, no: x.no, date: todayStr(), method: 'NEFT', ref: '' })}><Wallet size={14} />Record payment</button> }]} />
      </Card>
      <Card title="Paid & through payroll">
        <Table rows={s.expenses.filter((x: Any) => x.status === 'Paid' || x.payViaPayroll)} cols={[{ h: 'Claim', key: 'no' }, { h: 'Employee', text: (x: Any) => emp(x.empId).name }, { h: 'Amount', right: true, text: (x: Any) => inr(x.approved) },
          { h: 'Paid via', text: (x: Any) => (x.payment ? `${x.payment.method} · ${x.payment.ref}` : 'Next salary (payroll)') }, { h: 'Paid by', text: (x: Any) => x.payment?.by || '—' }, { h: 'Date', text: (x: Any) => fmtD(x.payment?.date) }]} />
      </Card>
      {pay && <Modal title={`Record payment · ${pay.no}`} onClose={() => setPay(null)} footer={<button className="btn primary" onClick={record}>Save payment</button>}>
        <Form value={pay} onChange={setPay} fields={[{ k: 'date', label: 'Payment date', type: 'date' }, { k: 'method', label: 'Method', type: 'select', options: ['NEFT', 'IMPS', 'UPI', 'Cheque', 'Cash'] }, { k: 'ref', label: 'Transaction reference (UTR / cheque no.)', req: true }]} /></Modal>}
    </Page>
  );
}
export function Ledger() {
  const s = useStore();
  const [tab, setTab] = useState('emp');
  const sum = (rows: Any[], st: string[], k = 'approved') => rows.filter((x) => st.includes(x.status)).reduce((a, x) => a + (x[k] || 0), 0);
  const byEmp = s.employees.map((e: Any) => { const r = s.expenses.filter((x: Any) => x.empId === e.id); return { id: e.id, name: e.name, submitted: r.filter((x: Any) => x.status !== 'Draft').reduce((a: number, x: Any) => a + x.amount, 0),
    approved: sum(r, ['Approved', 'Payment Processing', 'Paid']), payable: sum(r, ['Approved', 'Payment Processing']), paid: sum(r, ['Paid']) }; }).filter((x: Any) => x.submitted > 0);
  const byProj = s.projects.map((p: Any) => { const r = s.expenses.filter((x: Any) => x.projectId === p.id); return { id: p.id, name: p.name, submitted: r.filter((x: Any) => x.status !== 'Draft').reduce((a: number, x: Any) => a + x.amount, 0), approved: sum(r, ['Approved', 'Payment Processing', 'Paid']), payable: sum(r, ['Approved', 'Payment Processing']), paid: sum(r, ['Paid']) }; });
  const cols = [{ h: tab === 'emp' ? 'Employee' : 'Project', key: 'name' }, { h: 'Submitted', right: true, text: (x: Any) => inr(x.submitted) }, { h: 'Approved', right: true, text: (x: Any) => inr(x.approved) }, { h: 'Payable', right: true, text: (x: Any) => inr(x.payable) }, { h: 'Paid', right: true, text: (x: Any) => inr(x.paid) }];
  return (
    <Page title="Employee & Project Ledgers" sub="Module 18 · each amount counted once – separate payment or payroll, never both">
      <Tabs value={tab} onChange={setTab} tabs={[['emp', 'Employee-wise'], ['proj', 'Project-wise']]} />
      <Card><Table search={false} rows={tab === 'emp' ? byEmp : byProj} cols={cols} /></Card>
      <Card title="Project expense split"><Bars data={byProj.map((p: Any) => ({ k: p.name, v: p.approved }))} fmt={inr} /></Card>
    </Page>
  );
}

// ============================ 13–14 · Assets ============================
export function Assets() {
  const s = useStore();
  const [open, setOpen] = useState<Any>(null);
  const [add, setAdd] = useState<Any>(null);
  const [act, setAct] = useState<Any>({});
  function move(a: Any, kind: string) {
    if (['issue', 'transfer'].includes(kind) && !act.empId) return toast('Choose employee', 'bad');
    update((st) => {
      const x = st.assets.find((y: Any) => y.id === a.id);
      if (kind === 'issue' || kind === 'transfer') { x.history.push({ at: todayStr(), text: `${kind === 'issue' ? 'Issued' : 'Transferred'} to ${emp(act.empId).name}${act.cond ? ` · condition: ${act.cond}` : ''} by ${currentActor()}`, ack: false }); x.empId = act.empId; x.status = 'Issued';
        notify(act.empId, 'Asset issued – please acknowledge', `${x.name} (${x.code})`); }
      if (kind === 'return') { x.history.push({ at: todayStr(), text: `Returned by ${emp(x.empId).name} · condition: ${act.cond || 'Good'}`, ack: true }); x.empId = null; x.status = 'In stock'; x.cond = act.cond || 'Good'; }
      if (kind === 'repair') { x.history.push({ at: todayStr(), text: `Sent for repair: ${act.cond || 'not specified'}` }); x.status = 'Under repair'; x.empId = null; }
      if (kind === 'repaired') { x.history.push({ at: todayStr(), text: 'Repair complete – back in stock' }); x.status = 'In stock'; }
    }, { action: `Asset ${kind}`, target: a.code });
    setOpen(null); setAct({}); toast('Asset record updated');
  }
  return (
    <Page title="Asset Inventory" sub="Modules 13–14 · issue, acknowledgement, transfer, repair, return and exit clearance"
      actions={<button className="btn primary" onClick={() => setAdd({ cat: 'Laptop', status: 'In stock', purchase: todayStr() })}><Plus size={16} />Add asset</button>}>
      <div className="kpis k4">{['Issued', 'In stock', 'Under repair'].map((st) => <div key={st} className="kpi"><b>{s.assets.filter((a: Any) => a.status === st).length}</b><span className="small muted">{st}</span></div>)}
        <div className="kpi"><b>{inr(s.assets.reduce((a: number, x: Any) => a + x.cost, 0))}</b><span className="small muted">Inventory value</span></div></div>
      <Card pad={false}><div className="pad"><Table rows={s.assets} onRow={setOpen} filters={[{ key: 'c', label: 'Category', get: (a: Any) => a.cat }, { key: 's', label: 'Status', get: (a: Any) => a.status }]} cols={[
        { h: 'Asset ID', key: 'code' }, { h: 'Category', key: 'cat' }, { h: 'Name / model', key: 'name' }, { h: 'Serial / IMEI', key: 'serial' }, { h: 'Custodian', text: (a: Any) => (a.empId ? emp(a.empId).name : '—') },
        { h: 'Ack.', render: (a: Any) => (a.empId ? (a.history[a.history.length - 1]?.ack === false ? <Badge tone="warn">Pending</Badge> : <Badge tone="ok">Signed</Badge>) : '—') },
        { h: 'Warranty', text: (a: Any) => fmtD(a.warranty) }, { h: 'Status', render: (a: Any) => <Badge>{a.status}</Badge>, text: (a: Any) => a.status }]} /></div></Card>
      {open && <Modal title={`${open.code} · ${open.name}`} wide onClose={() => setOpen(null)}>
        <div className="grid g3 tight"><Info k="Category" v={open.cat} /><Info k="Serial / IMEI" v={open.serial} /><Info k="Purchase cost" v={inr(open.cost)} /><Info k="Purchase date" v={fmtD(open.purchase)} /><Info k="Warranty till" v={fmtD(open.warranty)} /><Info k="Condition" v={open.cond} /></div>
        <h3 className="mt">Actions</h3>
        <div className="row">
          <select className="inp" value={act.empId || ''} onChange={(e) => setAct({ ...act, empId: Number(e.target.value) })}><option value="">Employee…</option>{s.employees.filter((e: Any) => e.status !== 'Exited').map((e: Any) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          <input className="inp" placeholder="Condition / note" value={act.cond || ''} onChange={(e) => setAct({ ...act, cond: e.target.value })} />
          {open.status === 'In stock' && <button className="btn primary" onClick={() => move(open, 'issue')}>Issue</button>}
          {open.status === 'Issued' && <><button className="btn" onClick={() => move(open, 'transfer')}>Transfer</button><button className="btn" onClick={() => move(open, 'return')}>Return</button></>}
          {open.status !== 'Under repair' ? <button className="btn" onClick={() => move(open, 'repair')}>Send to repair</button> : <button className="btn" onClick={() => move(open, 'repaired')}>Mark repaired</button>}
        </div>
        <h3 className="mt">History</h3><ul className="feed">{open.history.map((h: Any, i: number) => <li key={i}>{h.text}{h.ack === false && <Badge tone="warn">awaiting acknowledgement</Badge>}<span className="small muted feed-t">{h.at}</span></li>)}</ul>
      </Modal>}
      {add && <Modal title="New asset" onClose={() => setAdd(null)} footer={<button className="btn primary" onClick={() => {
        if (!add.name) return toast('Name required', 'bad');
        update((st) => { const n = st.assets.filter((a: Any) => a.cat === add.cat).length + 1; st.assets.push({ ...add, id: nextId(), code: `AST-${add.cat.slice(0, 3).toUpperCase()}-${String(n).padStart(3, '0')}`, empId: null, cond: 'New', history: [] }); }, { action: 'Asset added', target: add.name });
        setAdd(null); toast('Asset added to inventory');
      }}>Save</button>}><Form value={add} onChange={setAdd} fields={[{ k: 'cat', label: 'Category', type: 'select', options: ['Laptop', 'Desktop', 'Mobile', 'SIM Card', 'Tablet', 'Vehicle', 'ID Card', 'Tools', 'Furniture', 'Other'] },
        { k: 'name', label: 'Name / brand / model', req: true }, { k: 'serial', label: 'Serial / IMEI' }, { k: 'cost', label: 'Purchase cost (₹)', type: 'number' }, { k: 'purchase', label: 'Purchase date', type: 'date' }, { k: 'warranty', label: 'Warranty till', type: 'date' }]} /></Modal>}
    </Page>
  );
}

// ============================ 19–20 · Audio studio ============================
export function Audio() {
  const s = useStore();
  const [tab, setTab] = useState('library');
  const [rem, setRem] = useState<Any>(null);
  async function upload(f: File | undefined, cat: string) {
    if (!f) return;
    if (!f.type.startsWith('audio/')) return toast('Only audio files (MP3, WAV, M4A, OGG)', 'bad');
    if (f.size > 2 * 1024 * 1024) return toast('Max 2 MB in preview (final system: configurable)', 'bad');
    const data = await readFile(f);
    update((st) => { st.sounds.push({ id: nextId(), name: f.name.replace(/\.[^.]+$/, ''), cat, source: 'Uploaded by admin', data, licensed: true, active: true, assign: 'All employees' }); }, { action: 'Sound uploaded', target: f.name });
    toast('Sound uploaded – confirm you hold the licence before activating');
  }
  const cats = ['Good Morning', 'Good Afternoon', 'Attendance Success', 'Check Out Thank You', 'Attendance Reminder', 'Late Attendance Alert', 'Duty Ending Reminder', 'Custom Ringtone'];
  return (
    <Page title="Voice, Ringtone & Reminder Studio" sub="Modules 19–20 · licensed company sounds, employee choices and shift-aware reminders">
      <div className="alert info">Android/iOS decide whether a reminder can play sound (Do-Not-Disturb, battery saver, silent mode). The app schedules notifications with the chosen sound and logs delivery – it cannot guarantee playback or behave like a phone call.</div>
      <Tabs value={tab} onChange={setTab} tabs={[['library', 'Sound library'], ['reminders', 'Reminder schedules'], ['prefs', 'Employee choices']]} />
      {tab === 'library' && <Card right={<label className="btn primary"><Upload size={16} />Upload audio<input type="file" accept="audio/*" hidden onChange={(e) => upload(e.target.files?.[0], 'Custom Ringtone')} /></label>} title="Library">
        <Table rows={s.sounds} cols={[{ h: 'Sound', key: 'name' }, { h: 'Category', key: 'cat' }, { h: 'Source', key: 'source' }, { h: 'Licence', render: (x: Any) => (x.licensed ? <Badge tone="ok">Licensed</Badge> : <Badge tone="bad">Unverified</Badge>) },
          { h: 'Assigned to', key: 'assign' }, { h: '', nosort: true, render: (x: Any) => <div className="row"><button className="btn sm" onClick={() => playSound(x)} aria-label={`Play ${x.name}`}><Play size={14} />Play</button>
            <button className="btn sm" onClick={() => update((st) => { const y = st.sounds.find((z: Any) => z.id === x.id); y.active = !y.active; }, { action: `Sound ${x.active ? 'deactivated' : 'activated'}`, target: x.name })}>{x.active ? 'Active' : 'Inactive'}</button></div> }]} />
        <p className="small muted mt">Recording a voice message uses the microphone in the Android app and desktop software; it is blocked inside this browser preview.</p>
        <div className="chips mt">{cats.map((c) => <label key={c} className="chip">+ {c}<input type="file" accept="audio/*" hidden onChange={(e) => upload(e.target.files?.[0], c)} /></label>)}</div></Card>}
      {tab === 'reminders' && <Card right={<button className="btn primary" onClick={() => setRem({ when: 'Shift start − 15 min', repeat: 'Once', skipOnLeave: true, active: true })}><Plus size={16} />New reminder</button>} title="Schedules (based on each employee’s shift)">
        <Table search={false} rows={s.reminders} cols={[{ h: 'Reminder', key: 'name' }, { h: 'When', key: 'when' }, { h: 'Sound', text: (r: Any) => (s.sounds.find((x: Any) => x.id === r.soundId) || {}).name },
          { h: 'Repeat', key: 'repeat' }, { h: 'Escalation', key: 'escalate' }, { h: 'Skips leave / holiday', text: (r: Any) => (r.skipOnLeave ? 'Yes' : 'No') }]} />
        <h3 className="mt">Today’s schedule preview</h3>
        <ul className="feed">{s.employees.filter((e: Any) => e.status === 'Active').slice(0, 6).map((e: Any) => { const sh = s.shifts.find((x: Any) => x.id === e.shiftId); const st = dayStatus(e, todayStr());
          return <li key={e.id}><b>{e.name}</b> · {['Leave', 'Holiday', 'Weekly off'].includes(st.status) ? <span className="muted">skipped – {st.status}</span> : <>check-in reminder {sh.start} −15 min · duty-ending {sh.end} −10 min</>}</li>; })}</ul></Card>}
      {tab === 'prefs' && <Card><Table rows={s.employees.filter((e: Any) => e.status === 'Active')} cols={[{ h: 'Employee', key: 'name' }, ...['Attendance Reminder', 'Attendance Success', 'Duty Ending Reminder'].map((c) => ({ h: c, text: (e: Any) => { const id = s.prefs[e.id]?.[c]; return id ? (s.sounds.find((x: Any) => x.id === id) || {}).name : 'Company default'; } }))]} /></Card>}
      {rem && <Modal title="New reminder" onClose={() => setRem(null)} footer={<button className="btn primary" onClick={() => { if (!rem.name || !rem.soundId) return toast('Name and sound required', 'bad'); update((st) => { st.reminders.push({ ...rem, id: nextId() }); }, { action: 'Reminder created', target: rem.name }); setRem(null); toast('Reminder scheduled for assigned employees'); }}>Save</button>}>
        <Form value={rem} onChange={setRem} fields={[{ k: 'name', label: 'Name', req: true }, { k: 'when', label: 'When', type: 'select', options: ['Shift start − 15 min', 'Shift start', 'Shift start + 15 min (if not checked in)', 'Break start', 'Shift end − 10 min', 'Shift end + 60 min (if not checked out)', 'Fixed time'] },
          { k: 'soundId', label: 'Sound', type: 'select', num: true, options: s.sounds.filter((x: Any) => x.active).map((x: Any) => [x.id, x.name]) }, { k: 'repeat', label: 'Repeat', type: 'select', options: ['Once', 'Every 5 min × 2', 'Every 15 min × 3'] },
          { k: 'escalate', label: 'Escalation' }, { k: 'skipOnLeave', label: 'Skip on approved leave / holidays', type: 'check' }]} /></Modal>}
    </Page>
  );
}

// ============================ 21 · Branding & Theme Builder ============================
export function Branding() {
  const s = useStore();
  const [t, setT] = useState<Any>(s.themes.find((x: Any) => x.active && x.app === 'admin'));
  async function logo(f: File | undefined, key: 'logo' | 'favicon') {
    if (!f) return;
    if (!f.type.startsWith('image/')) return toast('Upload a PNG, JPG or SVG image', 'bad');
    const data = await readFile(f);
    update((st) => { st.company[key] = data; st.themeHistory.unshift({ at: new Date().toISOString(), by: currentActor(), text: `${key === 'logo' ? 'Logo' : 'Favicon'} replaced (${f.name})` }); }, { action: `${key} uploaded`, target: f.name });
    toast(`${key === 'logo' ? 'Logo' : 'Favicon'} updated everywhere – dashboard, app and payslips`);
  }
  function saveTheme(activate: boolean) {
    update((st) => {
      if (t.id && st.themes.find((x: Any) => x.id === t.id)) Object.assign(st.themes.find((x: Any) => x.id === t.id), t); else { t.id = nextId(); st.themes.push({ ...t }); }
      if (activate) st.themes.forEach((x: Any) => { if (x.app === t.app) x.active = x.id === t.id; });
      st.themeHistory.unshift({ at: new Date().toISOString(), by: currentActor(), text: `${activate ? 'Published' : 'Saved'} theme “${t.name}” (${t.app})` });
    }, { action: activate ? 'Theme published' : 'Theme saved', target: t.name });
    toast(activate ? 'Theme published – applied without any code change' : 'Theme saved');
  }
  return (
    <Page title="Branding, Logo & Theme Builder" sub="Module 21 · upload logo/favicon, edit name & tagline, unlimited themes for Admin and Employee app, light/dark">
      <div className="grid g2">
        <Card title="Company identity">
          <div className="brand-prev">{s.company.logo ? <img src={s.company.logo} alt="Company logo" /> : <span className="logo-fallback big">SD</span>}<div><b>{s.company.name}</b><span className="small muted">{s.company.tagline}</span></div></div>
          <div className="row mt"><label className="btn"><Upload size={16} />Upload / replace logo<input type="file" accept="image/*" hidden onChange={(e) => logo(e.target.files?.[0], 'logo')} /></label>
            <label className="btn"><Upload size={16} />Favicon<input type="file" accept="image/*" hidden onChange={(e) => logo(e.target.files?.[0], 'favicon')} /></label></div>
          <Form value={s.company} onChange={(v: Any) => update((st) => { st.company.name = v.name; st.company.tagline = v.tagline; })} fields={[{ k: 'name', label: 'Company name' }, { k: 'tagline', label: 'Tagline' }]} />
          <div className="row"><span className="small muted">Mode:</span><button className={`btn sm ${s.mode === 'light' ? 'primary' : ''}`} onClick={() => update((st) => { st.mode = 'light'; })}><Sun size={14} />Light</button><button className={`btn sm ${s.mode === 'dark' ? 'primary' : ''}`} onClick={() => update((st) => { st.mode = 'dark'; })}><Moon size={14} />Dark</button></div>
        </Card>
        <Card title="Theme editor" right={<select className="inp sm" value={t.id || ''} onChange={(e) => setT({ ...s.themes.find((x: Any) => x.id === Number(e.target.value)) })}>{s.themes.map((x: Any) => <option key={x.id} value={x.id}>{x.name}{x.active ? ' ●' : ''}</option>)}</select>}>
          <Form value={t} onChange={setT} fields={[{ k: 'name', label: 'Theme name' }, { k: 'app', label: 'Applies to', type: 'select', options: [['admin', 'Admin dashboard & desktop'], ['employee', 'Employee app']] },
            { k: 'primary', label: 'Primary colour', type: 'color' }, { k: 'navy', label: 'Sidebar / app bar', type: 'color' }, { k: 'accent', label: 'Accent', type: 'color' }, { k: 'radius', label: 'Corner radius (px)', type: 'number' }]} />
          <div className="theme-prev" style={{ ['--p' as Any]: t.primary, ['--n' as Any]: t.navy, ['--a' as Any]: t.accent, borderRadius: t.radius }}>
            <div className="tp-side" /><div className="tp-main"><div className="tp-card" style={{ borderRadius: t.radius }}><b>128</b><span>Employees</span></div><div className="tp-btn" style={{ borderRadius: t.radius }}>Approve</div><div className="tp-acc" /></div></div>
          <div className="row mt"><button className="btn" onClick={() => setT({ ...t, id: undefined, name: `${t.name} copy`, active: false })}>Duplicate as new</button><button className="btn" onClick={() => saveTheme(false)}>Save</button><button className="btn primary" onClick={() => saveTheme(true)}>Save & publish</button></div>
        </Card>
      </div>
      <Card title="Brand change history"><ul className="feed">{s.themeHistory.slice(0, 8).map((h: Any, i: number) => <li key={i}>{h.text} <span className="muted">– {h.by}</span><span className="small muted feed-t">{h.at.slice(0, 16).replace('T', ' ')}</span></li>)}</ul></Card>
    </Page>
  );
}

// ============================ 22 · Tasks & performance ============================
export function Tasks() {
  const s = useStore();
  const [add, setAdd] = useState<Any>(null);
  const cols = ['To do', 'In progress', 'Submitted for approval', 'Overdue', 'Done'];
  return (
    <Page title="Tasks, Work Activity & Performance" sub="Module 22 · assign, track, approve completion; appraisals"
      actions={<button className="btn primary" onClick={() => setAdd({ priority: 'Medium', status: 'To do', due: todayStr(), progress: 0 })}><Plus size={16} />New task</button>}>
      <div className="kanban">{cols.map((c) => <div key={c} className="kcol"><h3>{c} <span className="muted">{s.tasks.filter((t: Any) => t.status === c).length}</span></h3>
        {s.tasks.filter((t: Any) => t.status === c).map((t: Any) => <div key={t.id} className="kcard"><b>{t.title}</b><span className="small muted">{emp(t.empId).name} · {projName(t.projectId)}</span>
          <div className="bar-track"><i style={{ width: `${t.progress}%` }} /></div><div className="row sm-gap"><Badge tone={t.priority === 'High' ? 'bad' : t.priority === 'Medium' ? 'warn' : 'muted'}>{t.priority}</Badge><span className="small">Due {fmtD(t.due)}</span></div>
          {c === 'Submitted for approval' && <button className="btn sm ok" onClick={() => update((st) => { st.tasks.find((x: Any) => x.id === t.id).status = 'Done'; notify(t.empId, 'Task completion approved', t.title); }, { action: 'Task approved', target: t.title })}>Approve completion</button>}
        </div>)}</div>)}</div>
      <Card title="Performance appraisals"><Table search={false} rows={s.appraisals.map((a: Any, i: number) => ({ ...a, id: i }))} cols={[{ h: 'Employee', text: (a: Any) => emp(a.empId).name }, { h: 'Period', key: 'period' },
        { h: 'Rating', render: (a: Any) => <span className="row sm-gap"><Star size={14} className="star" />{a.rating} / 5</span> }, { h: 'Reviewer', key: 'reviewer' },
        { h: 'Tasks done', right: true, text: (a: Any) => s.tasks.filter((t: Any) => t.empId === a.empId && t.status === 'Done').length }]} /></Card>
      {add && <Modal title="New task" onClose={() => setAdd(null)} footer={<button className="btn primary" onClick={() => { if (!add.title || !add.empId) return toast('Title and assignee required', 'bad'); update((st) => { st.tasks.push({ ...add, id: nextId() }); notify(add.empId, 'New task assigned', add.title); }, { action: 'Task assigned', target: add.title }); setAdd(null); toast('Task assigned – employee notified'); }}>Assign</button>}>
        <Form value={add} onChange={setAdd} fields={[{ k: 'title', label: 'Task', req: true, full: true }, { k: 'empId', label: 'Assign to', type: 'select', num: true, options: s.employees.map((e: Any) => [e.id, e.name]) }, { k: 'projectId', label: 'Project', type: 'select', num: true, options: s.projects.map((p: Any) => [p.id, p.name]) },
          { k: 'due', label: 'Deadline', type: 'date' }, { k: 'priority', label: 'Priority', type: 'select', options: ['Low', 'Medium', 'High'] }]} /></Modal>}
    </Page>
  );
}

// ============================ 23 · HR lifecycle ============================
export function HR() {
  const s = useStore();
  const [tab, setTab] = useState('recruit');
  const [ann, setAnn] = useState<Any>(null);
  const stages = ['Applied', 'Screening', 'Interview', 'Offer', 'Joined'];
  const clearance = (x: Any) => {
    const assets = s.assets.filter((a: Any) => a.empId === x.empId);
    const claims = s.expenses.filter((e: Any) => e.empId === x.empId && ['Submitted', 'Under Review', 'Approved', 'Payment Processing'].includes(e.status));
    return { assets, claims };
  };
  return (
    <Page title="HR Lifecycle" sub="Module 23 · recruitment, onboarding, documents, announcements, warnings, exit and full & final">
      <Tabs value={tab} onChange={setTab} tabs={[['recruit', 'Recruitment'], ['docs', 'Documents'], ['ann', 'Announcements'], ['exit', 'Exit & F&F']]} />
      {tab === 'recruit' && <div className="kanban">{stages.map((st) => <div key={st} className="kcol"><h3>{st} <span className="muted">{s.candidates.filter((c: Any) => c.stage === st).length}</span></h3>
        {s.candidates.filter((c: Any) => c.stage === st).map((c: Any) => <div key={c.id} className="kcard"><b>{c.name}</b><span className="small muted">{c.position} · {c.source}</span>
          {st !== 'Joined' && <button className="btn sm" onClick={() => update((x) => { const y = x.candidates.find((z: Any) => z.id === c.id); y.stage = stages[stages.indexOf(st) + 1]; }, { action: 'Candidate moved', target: `${c.name} → ${stages[stages.indexOf(st) + 1]}` })}>Move to {stages[stages.indexOf(st) + 1]} →</button>}</div>)}</div>)}</div>}
      {tab === 'docs' && <Card><Table rows={s.docs} cols={[{ h: 'Employee', text: (d: Any) => emp(d.empId).name }, { h: 'Document', key: 'name' }, { h: 'Type', key: 'kind' },
        { h: 'Verification', render: (d: Any) => (d.verified ? <Badge tone="ok">Verified</Badge> : <button className="btn sm" onClick={() => update((x) => { x.docs.find((y: Any) => y.id === d.id).verified = true; }, { action: 'Document verified', target: `${emp(d.empId).name} ${d.name}` })}>Verify</button>) }]} />
        <p className="small muted mt">Sensitive documents are visible only to HR and Super Admin; ID numbers are stored encrypted and masked.</p></Card>}
      {tab === 'ann' && <Card right={<button className="btn primary" onClick={() => setAnn({ audience: 'All' })}><Megaphone size={16} />New announcement</button>}>
        <ul className="feed">{s.announcements.map((a: Any) => <li key={a.id}><b>{a.title}</b> <Badge tone="info">{a.audience}</Badge><div className="small">{a.body}</div><span className="small muted feed-t">{fmtD(a.at)}</span></li>)}</ul></Card>}
      {tab === 'exit' && s.exits.map((x: Any) => { const c = clearance(x); return (
        <Card key={x.id} title={`${emp(x.empId).name} · ${x.type}`} right={<Badge>{x.status}</Badge>}>
          <div className="grid g3 tight"><Info k="Applied" v={fmtD(x.applied)} /><Info k="Last working day" v={fmtD(x.lastDay)} /><Info k="Designation" v={desigName(emp(x.empId).desig)} /></div>
          <h3 className="mt">Clearance checklist</h3>
          <ul className="checklist">{Object.entries(x.checklist).map(([k, v]: Any) => {
            const blocked = (k === 'Assets returned' && c.assets.length > 0) || (k === 'Expense claims settled' && c.claims.length > 0);
            return <li key={k}><label className="check"><input type="checkbox" checked={v} disabled={blocked} onChange={() => update((st) => { const e = st.exits.find((y: Any) => y.id === x.id); e.checklist[k] = !v; }, { action: 'Exit checklist updated', target: `${emp(x.empId).name}: ${k}` })} />{k}</label>
              {k === 'Assets returned' && c.assets.length > 0 && <span className="small bad-t">Unreturned: {c.assets.map((a: Any) => a.code).join(', ')}</span>}
              {k === 'Expense claims settled' && c.claims.length > 0 && <span className="small bad-t">Open claims: {c.claims.map((e: Any) => e.no).join(', ')}</span>}</li>; })}</ul>
          <div className="result"><span className="small muted">Full & final (preview)</span><b>{inr(payrollFor(emp(x.empId), nextPeriod()).net)}</b><span className="small">Salary to date + approved reimbursements; any recovery needs authorised review and lawful basis.</span></div>
        </Card>); })}
      {ann && <Modal title="New announcement" onClose={() => setAnn(null)} footer={<button className="btn primary" onClick={() => { if (!ann.title) return; update((st) => { st.announcements.unshift({ ...ann, id: nextId(), at: todayStr() }); st.employees.forEach((e: Any) => notify(e.id, `📢 ${ann.title}`, ann.body || '')); }, { action: 'Announcement published', target: ann.title }); setAnn(null); toast('Published to employee app'); }}>Publish</button>}>
        <Form value={ann} onChange={setAnn} fields={[{ k: 'title', label: 'Title', req: true, full: true }, { k: 'body', label: 'Message', type: 'textarea', full: true }, { k: 'audience', label: 'Audience', type: 'select', options: ['All', ...s.departments.map((d: Any) => d.name)] }]} /></Modal>}
    </Page>
  );
}

// ============================ 24 · Reports, roles, settings, audit ============================
export function Reports() {
  const s = useStore();
  const [r, setR] = useState('attendance');
  const today = todayStr();
  const data: Any = {
    attendance: { cols: ['Employee', 'Department', 'Present', 'Late', 'Absent', 'Leave'], rows: s.employees.filter((e: Any) => e.status === 'Active').map((e: Any) => { const p = payrollFor(e, nextPeriod()); const c = (st: string[]) => p.cal.filter((x: Any) => st.includes(x.status) && x.date <= today).length;
      return [e.name, deptName(e.dept), c(['Present', 'Late', 'Half day', 'Working']), p.lateCount, c(['Absent']), c(['Leave'])]; }) },
    leave: { cols: ['Employee', 'Type', 'From', 'To', 'Days', 'Status'], rows: s.leaves.map((l: Any) => [emp(l.empId).name, l.type, l.from, l.to, l.days, l.status]) },
    payroll: { cols: ['Employee', 'Gross', 'Earnings', 'Deductions', 'Net'], rows: s.employees.filter((e: Any) => e.status === 'Active').map((e: Any) => { const p = payrollFor(e, nextPeriod()); return [e.name, Math.round(p.gross), Math.round(p.earnings), Math.round(p.deductions), Math.round(p.net)]; }) },
    expense: { cols: ['Claim', 'Employee', 'Project', 'Category', 'Claimed', 'Approved', 'Status'], rows: s.expenses.map((x: Any) => [x.no, emp(x.empId).name, projName(x.projectId), x.category, x.amount, x.approved ?? '', x.status]) },
    asset: { cols: ['Asset', 'Category', 'Custodian', 'Status'], rows: s.assets.map((a: Any) => [a.code, a.cat, a.empId ? emp(a.empId).name : '', a.status]) },
    gps: { cols: ['Employee', 'Site', 'Accuracy (m)', 'Last update (min ago)', 'Distance (km)'], rows: s.gps.map((g: Any) => [emp(g.empId).name, siteName(emp(g.empId).siteId), g.accuracy, g.updatedMinAgo, g.km]) },
  };
  const d = data[r];
  return (
    <Page title="Reports & Analytics" sub="Module 24 · filter, view and export (PDF / Excel / CSV in the final system)"
      actions={<button className="btn primary" onClick={() => copyText([d.cols.join('\t'), ...d.rows.map((x: Any[]) => x.join('\t'))].join('\n'))}><Copy size={16} />Copy for Excel</button>}>
      <Tabs value={r} onChange={setR} tabs={[['attendance', 'Attendance register'], ['leave', 'Leave register'], ['payroll', 'Payroll summary'], ['expense', 'Expenses'], ['asset', 'Assets'], ['gps', 'GPS tracking']]} />
      <Card pad={false}><div className="pad"><Table rows={d.rows.map((x: Any[], i: number) => ({ id: i, x }))} cols={d.cols.map((c: string, i: number) => ({ h: c, right: typeof d.rows[0]?.[i] === 'number', text: (row: Any) => (typeof row.x[i] === 'number' && c !== 'Days' && !c.includes('(') && !['Present', 'Late', 'Absent', 'Leave'].includes(c) ? inr(row.x[i]) : row.x[i]), sort: (row: Any) => row.x[i] }))} /></div></Card>
    </Page>
  );
}
export function Roles() {
  const s = useStore();
  const keys = [['dashboard', 'Dashboard'], ['employees', 'Employees'], ['attendance', 'Attendance'], ['gps', 'GPS map'], ['rules', 'Salary & attendance rules'], ['payroll', 'Payroll'], ['payslips', 'Payslips'], ['leave', 'Leave approvals'],
    ['expenses', 'Expense approvals'], ['reimburse', 'Reimbursements'], ['ledger', 'Ledgers'], ['assets', 'Assets'], ['allowances', 'Allowances'], ['audio', 'Audio studio'], ['branding', 'Branding'], ['tasks', 'Tasks'], ['hr', 'HR lifecycle'], ['reports', 'Reports'], ['roles', 'Roles'], ['audit', 'Audit logs']];
  return (
    <Page title="User Roles & Permissions" sub="Module 24 · granular, role-based access; salary and GPS access are restricted">
      <Card pad={false}><div className="pad table-wrap"><table className="t matrix"><thead><tr><th>Permission</th>{s.roles.map((r: string) => <th key={r}>{r}</th>)}</tr></thead>
        <tbody>{keys.map(([k, l]) => <tr key={k}><td>{l}</td>{s.roles.map((r: string) => <td key={r} className="center">{PERMS[r] === '*' || (PERMS[r] || []).includes(k) ? '✓' : '—'}</td>)}</tr>)}</tbody></table>
        <p className="small muted mt">Employees use the Android app with self-service access only. Use “View as” in the top bar to check what each role sees.</p></div></Card>
      <Card title="Users"><Table rows={s.employees} cols={[{ h: 'User', key: 'name' }, { h: 'Login', key: 'code' }, { h: 'Role', key: 'role' }, { h: '2-step', text: (e: Any) => (['Super Admin', 'HR Manager', 'Accountant'].includes(e.role) ? 'Required' : 'Optional') }, { h: 'Status', render: (e: Any) => <Badge>{e.status}</Badge> }]} /></Card>
    </Page>
  );
}
export function Settings() {
  const s = useStore();
  return (
    <Page title="System Settings" sub="Security, backups and integrations">
      <div className="grid g2">
        <Card title="Security"><ul className="checklist static">
          <li><ShieldCheck size={16} />Passwords hashed (Argon2id); no default production admin password – first Super Admin set during installation</li>
          <li><KeyRound size={16} />JWT access + refresh tokens; 2-step login for Super Admin, HR and Accountant</li>
          <li><ShieldCheck size={16} />Bank account, PAN and Aadhaar fields encrypted at rest (AES-256-GCM), shown masked</li>
          <li><ShieldCheck size={16} />Files served only through permission-checked signed links</li>
          <li><ShieldCheck size={16} />GPS only during punched-in sessions with recorded consent; retention 90 days (configurable)</li></ul></Card>
        <Card title="Backups"><ul className="checklist static"><li><Database size={16} />Nightly PostgreSQL dump + uploaded files, 30 daily / 12 monthly copies</li><li><Database size={16} />Restore tested monthly (runbook in deployment guide)</li></ul>
          <h3 className="mt">Integrations (credentials needed)</h3><ul className="checklist static"><li>Firebase Cloud Messaging – push notifications</li><li>Google Maps API key – live map tiles</li><li>SMTP – email payslips/alerts</li><li>Licensed sound library provider (optional)</li></ul></Card>
      </div>
      <Card title="Preview data"><p className="small">This preview keeps sample data in your browser only.</p><button className="btn" onClick={() => { resetAll(); toast('Preview data reset'); }}><RotateCcw size={16} />Reset preview data</button></Card>
    </Page>
  );
}
export function Audit() {
  const s = useStore();
  return (
    <Page title="Audit Logs" sub="Every create, change, approval and payment – append-only">
      <Card pad={false}><div className="pad"><Table rows={s.audit.map((a: Any, i: number) => ({ ...a, id: i }))} pageSize={20} filters={[{ key: 'w', label: 'User', get: (a: Any) => a.who }]}
        cols={[{ h: 'Time', text: (a: Any) => a.at.replace('T', ' ').slice(0, 16) }, { h: 'User', key: 'who' }, { h: 'Action', key: 'action' }, { h: 'Record', key: 'target' }]} /></div></Card>
    </Page>
  );
}
