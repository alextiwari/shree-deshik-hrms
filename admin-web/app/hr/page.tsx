'use client';
import React, { useState } from 'react';
import { Plus, FileDown, Upload, CheckCircle2, AlertTriangle } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, Drawer, KV, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, download, fmtD, fmtDT, inr, session, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';
import { DocList } from '@/components/DocList';

const STAGES = ['applied', 'screening', 'interview', 'offered', 'hired', 'rejected'];
export default function HR() {
  const hrAdmin = can('exits.manage');
  const [tab, setTab] = useState('exits');
  const [exits, rExits] = useLoad<any[]>(tab === 'exits' ? '/exits' : null, [tab]);
  const [openings, rOpen] = useLoad<any[]>(tab === 'recruitment' && can('recruitment.manage') ? '/recruitment/openings' : null, [tab]);
  const [cands, rCands] = useLoad<any[]>(tab === 'recruitment' && can('recruitment.manage') ? '/recruitment/candidates' : null, [tab]);
  const [onb, rOnb] = useLoad<any[]>(tab === 'onboarding' ? '/onboarding' : null, [tab]);
  const [exp] = useLoad<any[]>(tab === 'documents' ? '/documents/expiring?days=60' : null, [tab]);
  const [warns, rWarns] = useLoad<any[]>(tab === 'warnings' ? '/hr/warnings' : null, [tab]);
  const [anns, rAnns] = useLoad<any[]>(tab === 'announcements' ? '/announcements' : null, [tab]);
  const [emps] = useLoad<any>('/employees?pageSize=200'); const [deps] = useLoad<any[]>('/departments'); const [desig] = useLoad<any[]>('/designations'); const [projects] = useLoad<any[]>('/projects');
  const [ex, setEx] = useState<number | null>(null); const [newEx, setNewEx] = useState<any>(null);
  const [op, setOp] = useState<any>(null); const [cd, setCd] = useState<any>(null); const [cdOpen, setCdOpen] = useState<any>(null); const [hire, setHire] = useState<any>(null);
  const [onbEmp, setOnbEmp] = useState<any>(null); const [docEmp, setDocEmp] = useState<any>(null); const [wn, setWn] = useState<any>(null); const [an, setAn] = useState<any>(null);
  const people = (emps?.rows || []).filter((e: any) => e.status !== 'Exited');
  return (
    <Shell title="HR Lifecycle">
      <Page title="HR Lifecycle" sub="Module 23 · recruitment → onboarding → documents → warnings → exit clearance → Full & Final">
        <Tabs value={tab} onChange={setTab} tabs={[['exits', 'Exits & Full & Final'], ...(hrAdmin ? [['recruitment', 'Recruitment'], ['onboarding', 'Onboarding'], ['documents', 'Documents'], ['warnings', 'Warnings']] : []), ['announcements', 'Announcements']]} />
        {tab === 'exits' && <Card title="Exits in progress and history" right={hrAdmin && <button className="btn primary" onClick={() => setNewEx({ exitType: 'resignation', requestedLastDay: todayIST(), noticeDays: 30 })}><Plus size={16} />Start exit</button>}><div className="pad">
          <p className="small muted mb">Clearance is linked to real records: unreturned assets, claims in review, pending leave and advances are picked up automatically.</p>
          <Table rows={exits || []} onRow={(x: any) => setEx(x.id)} empty="No exits" cols={[{ h: 'Employee', text: (x: any) => `${x.full_name} (${x.code})` }, { h: 'Department', text: (x: any) => x.department || '—' },
            { h: 'Type', text: (x: any) => x.exit_type.replace('_', ' ') }, { h: 'Last day', text: (x: any) => fmtD(x.approved_last_day || x.requested_last_day) }, { h: 'Status', render: (x: any) => <Status s={x.status} />, text: (x: any) => x.status },
            { h: 'Clearance', render: (x: any) => ['clearance', 'settlement'].includes(x.status) ? (x.pending_items ? <Badge tone="warn">{x.pending_items} pending</Badge> : <Badge tone="ok">done</Badge>) : '—' },
            { h: 'F&F', text: (x: any) => (x.fnf_status ? `${x.fnf_status} · ${inr(x.fnf_net)}` : '—') }]} /></div></Card>}
        {tab === 'recruitment' && <><div className="row mb"><button className="btn" onClick={() => setOp({ positions: 1, status: 'open' })}><Plus size={16} />Opening</button><button className="btn primary" onClick={() => setCd({})}><Plus size={16} />Candidate</button></div>
          <Card title="Openings"><Table search={false} rows={openings || []} onRow={(o: any) => setOp({ id: o.id, title: o.title, departmentId: o.department_id || '', designationId: o.designation_id || '', projectId: o.project_id || '', positions: o.positions, status: o.status, description: o.description })} cols={[
            { h: 'Position', key: 'title' }, { h: 'Department', text: (o: any) => o.department || '—' }, { h: 'Project', text: (o: any) => o.project_name || '—' }, { h: 'Positions', right: true, key: 'positions' },
            { h: 'Candidates', right: true, key: 'candidates' }, { h: 'Hired', right: true, key: 'hired' }, { h: 'Status', render: (o: any) => <Status s={o.status} /> }]} /></Card>
          <Card title="Pipeline"><div className="pipeline">{STAGES.map((s) => <div className="pcol" key={s}><h4>{s} ({(cands || []).filter((c: any) => c.stage === s).length})</h4>
            {(cands || []).filter((c: any) => c.stage === s).map((c: any) => <button key={c.id} className="pcard" onClick={() => setCdOpen(c)}><b>{c.full_name}</b><div className="small muted">{c.opening_title}</div>
              {c.interview_at && s === 'interview' && <div className="small">{fmtDT(c.interview_at)}</div>}{c.employee_code && <div className="small ok-t">{c.employee_code}</div>}</button>)}</div>)}</div></Card></>}
        {tab === 'onboarding' && <Card title="New joiners – checklist"><Table rows={onb || []} onRow={(e: any) => setOnbEmp(e)} empty="No one is onboarding" cols={[{ h: 'Employee', text: (e: any) => `${e.full_name} (${e.code})` }, { h: 'Joined', text: (e: any) => fmtD(e.joining_date) },
          { h: 'Done', render: (e: any) => <>{e.done}/{e.items} <div className="progress"><i style={{ width: `${(e.done / e.items) * 100}%` }} /></div></>, sort: (e: any) => e.done / e.items }]} /></Card>}
        {tab === 'documents' && <><Card title="Employee documents" right={<select className="inp sm" value={docEmp?.id || ''} onChange={(e) => setDocEmp(people.find((p: any) => p.id === Number(e.target.value)) || null)} aria-label="Employee"><option value="">Choose employee…</option>{people.map((p: any) => <option key={p.id} value={p.id}>{p.full_name} ({p.code})</option>)}</select>}>
          {docEmp ? <DocList emp={docEmp} /> : <p className="muted">Choose an employee. Documents are visible only to HR / Super Admin and the employee; every download is logged.</p>}</Card>
          <Card title="Expiring within 60 days"><Table search={false} rows={exp || []} empty="Nothing expiring" cols={[{ h: 'Employee', text: (d: any) => `${d.full_name} (${d.code})` }, { h: 'Document', key: 'title' }, { h: 'Type', text: (d: any) => d.doc_type.replace(/_/g, ' ') },
            { h: 'Expires', render: (d: any) => <span className={d.expires_on < todayIST() ? 'bad-t' : 'warn-t'}>{fmtD(d.expires_on)}</span> }]} /></Card></>}
        {tab === 'warnings' && <Card right={<button className="btn" onClick={() => setWn({ level: 'verbal', issuedOn: todayIST() })}><Plus size={16} />Issue warning</button>}>
          <Table rows={warns || []} cols={[{ h: 'Employee', text: (w: any) => `${w.full_name} (${w.code})` }, { h: 'Level', render: (w: any) => <Badge tone={w.level === 'final' ? 'bad' : w.level === 'written' ? 'warn' : 'muted'}>{w.level}</Badge> },
            { h: 'Subject', render: (w: any) => <>{w.subject}<div className="small muted">{w.details}</div></> }, { h: 'Issued', text: (w: any) => `${fmtD(w.issued_on)} · ${w.issued_by_login}` },
            { h: 'Employee response', render: (w: any) => (w.acknowledged_at ? <>{w.employee_response || 'Acknowledged'}<div className="small muted">{fmtDT(w.acknowledged_at)}</div></> : <Badge tone="warn">not yet seen</Badge>) }]} /></Card>}
        {tab === 'announcements' && <Card right={can('announcements.write') && <button className="btn primary" onClick={() => setAn({ audience: 'all', pinned: false })}><Plus size={16} />Announcement</button>}>
          {(anns || []).map((a: any) => <div key={a.id} className={`ann ${a.pinned ? 'pinned' : ''}`}><div className="row between"><b>{a.pinned ? '📌 ' : ''}{a.title}</b><span className="small muted">{a.audience_name} · {fmtDT(a.publish_at)} · read by {a.reads}</span></div><p className="small" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</p></div>)}
          {anns && !anns.length && <div className="empty">No announcements</div>}</Card>}

        {ex && <ExitDrawer id={ex} onClose={() => setEx(null)} onChanged={rExits} />}
        {newEx && <Modal title="Start exit" onClose={() => setNewEx(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/exits', { body: { ...newEx, noticeDays: Number(newEx.noticeDays) } }), 'Exit started – HR & manager notified', toast, rExits)) setNewEx(null); }}>Start</button>}>
          <Form value={newEx} onChange={setNewEx} fields={[{ k: 'employeeId', label: 'Employee', type: 'select', num: true, req: true, options: people.map((e: any) => [e.id, `${e.full_name} (${e.code})`]) },
            { k: 'exitType', label: 'Type', type: 'select', empty: false, options: [['resignation', 'Resignation'], ['termination', 'Termination'], ['retirement', 'Retirement'], ['contract_end', 'Contract end'], ['absconding', 'Absconding']] },
            { k: 'requestedLastDay', label: 'Last working day', type: 'date' }, { k: 'noticeDays', label: 'Notice period (days)', type: 'number' }, { k: 'reason', label: 'Reason / reference', type: 'textarea', req: true, full: true }]} />
          <p className="small muted">For termination, keep the show-cause notice, enquiry record and approvals on file – the system records the decision, not the legal process.</p></Modal>}
        {op && <Modal title={op.id ? 'Edit opening' : 'New opening'} onClose={() => setOp(null)} footer={<button className="btn primary" onClick={async () => {
          const body: any = { ...op, positions: Number(op.positions) }; delete body.id; Object.keys(body).forEach((k) => body[k] === '' && delete body[k]);
          if (await act(() => (op.id ? api(`/recruitment/openings/${op.id}`, { method: 'PUT', body }) : api('/recruitment/openings', { body })), 'Saved', toast, rOpen)) setOp(null);
        }}>Save</button>}><Form value={op} onChange={setOp} fields={[{ k: 'title', label: 'Position', req: true }, { k: 'positions', label: 'Positions', type: 'number' },
          { k: 'departmentId', label: 'Department', type: 'select', num: true, options: (deps || []).map((d: any) => [d.id, d.name]) }, { k: 'designationId', label: 'Designation', type: 'select', num: true, options: (desig || []).map((d: any) => [d.id, d.name]) },
          { k: 'projectId', label: 'Project', type: 'select', num: true, options: (projects || []).map((p: any) => [p.id, p.name]) }, { k: 'status', label: 'Status', type: 'select', empty: false, options: [['open', 'Open'], ['on_hold', 'On hold'], ['closed', 'Closed']] },
          { k: 'description', label: 'Job description', type: 'textarea', full: true }]} /></Modal>}
        {cd && <Modal title="Add candidate" onClose={() => setCd(null)} footer={<button className="btn primary" onClick={async () => {
          const fd = new FormData(); Object.entries(cd).forEach(([k, v]) => v !== '' && v != null && k !== 'resume' && fd.append(k, String(v))); if (cd.resume) fd.append('resume', cd.resume);
          if (await act(() => api('/recruitment/candidates', { form: fd }), 'Candidate added', toast, rCands)) setCd(null);
        }}>Add</button>}><Form value={cd} onChange={setCd} fields={[{ k: 'openingId', label: 'Opening', type: 'select', num: true, req: true, options: (openings || []).filter((o: any) => o.status === 'open').map((o: any) => [o.id, o.title]) },
          { k: 'fullName', label: 'Name', req: true }, { k: 'mobile', label: 'Mobile', req: true }, { k: 'email', label: 'Email' }, { k: 'source', label: 'Source (referral, portal…)' }, { k: 'expectedSalary', label: 'Expected salary ₹', type: 'number' }, { k: 'notes', label: 'Notes', type: 'textarea', full: true }]} />
          <label className="lbl">Resume (PDF / image)</label><input type="file" accept=".pdf,image/png,image/jpeg" onChange={(e) => setCd({ ...cd, resume: e.target.files?.[0] })} /></Modal>}
        {cdOpen && <Drawer title={cdOpen.full_name} sub={`${cdOpen.opening_title} · ${cdOpen.mobile}`} onClose={() => setCdOpen(null)}>
          <div className="row mb"><Status s={cdOpen.stage} />{cdOpen.resume_name && <button className="btn sm" onClick={() => download(`/recruitment/candidates/${cdOpen.id}/resume`, cdOpen.resume_name)}><FileDown size={14} />Resume</button>}</div>
          <KV items={[['Source', cdOpen.source], ['Expected', inr(cdOpen.expected_salary)], ['Offered', inr(cdOpen.offered_salary)], ['Interview', fmtDT(cdOpen.interview_at)]]} />
          {cdOpen.notes && <p className="small">{cdOpen.notes}</p>}
          {!['hired', 'rejected', 'withdrawn'].includes(cdOpen.stage) && <StageForm c={cdOpen} onDone={() => { setCdOpen(null); rCands(); }} onHire={() => setHire({ id: cdOpen.id, name: cdOpen.full_name, joiningDate: todayIST(), grossSalary: cdOpen.offered_salary, employmentType: 'Probation' })} />}
        </Drawer>}
        {hire && <Modal title={`Hire ${hire.name}`} onClose={() => setHire(null)} footer={<button className="btn primary" onClick={async () => {
          const body: any = { ...hire, grossSalary: Number(hire.grossSalary) }; delete body.id; delete body.name; Object.keys(body).forEach((k) => body[k] === '' && delete body[k]);
          try { const r: any = await api(`/recruitment/candidates/${hire.id}/hire`, { body }); toast(`Employee ${r.employee.code} created – onboarding checklist started`); setHire(null); setCdOpen(null); rCands(); rOpen(); } catch (e: any) { toast(e.message, 'bad'); }
        }}>Create employee</button>}><Form value={hire} onChange={setHire} fields={[{ k: 'joiningDate', label: 'Joining date', type: 'date' }, { k: 'grossSalary', label: 'Gross salary ₹ / month', type: 'number' },
          { k: 'employmentType', label: 'Type', type: 'select', empty: false, options: ['Permanent', 'Contract', 'Part-time', 'Probation', 'Daily wage', 'Intern'] }, { k: 'reportingManagerId', label: 'Reporting manager', type: 'select', num: true, options: people.map((e: any) => [e.id, e.full_name]) },
          { k: 'departmentId', label: 'Department', type: 'select', num: true, options: (deps || []).map((d: any) => [d.id, d.name]) }, { k: 'projectId', label: 'Project', type: 'select', num: true, options: (projects || []).map((p: any) => [p.id, p.name]) }]} />
          <p className="small muted">Then assign a shift and attendance rule, and create the login (Users & Roles).</p></Modal>}
        {onbEmp && <OnboardingDrawer emp={onbEmp} onClose={() => { setOnbEmp(null); rOnb(); }} />}
        {wn && <Modal title="Issue warning" onClose={() => setWn(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/hr/warnings', { body: wn }), 'Warning issued – employee notified', toast, rWarns)) setWn(null); }}>Issue</button>}>
          <Form value={wn} onChange={setWn} fields={[{ k: 'employeeId', label: 'Employee', type: 'select', num: true, req: true, options: people.map((e: any) => [e.id, `${e.full_name} (${e.code})`]) }, { k: 'level', label: 'Level', type: 'select', empty: false, options: [['verbal', 'Verbal'], ['written', 'Written'], ['final', 'Final']] },
            { k: 'issuedOn', label: 'Date', type: 'date' }, { k: 'subject', label: 'Subject', req: true }, { k: 'details', label: 'What happened (facts, dates, witnesses)', type: 'textarea', req: true, full: true }]} />
          <p className="small muted">The employee sees the warning in self-service and can respond.</p></Modal>}
        {an && <Modal title="New announcement" onClose={() => setAn(null)} footer={<button className="btn primary" onClick={async () => { try { const r: any = await api('/announcements', { body: { ...an, audienceId: an.audience === 'all' ? undefined : Number(an.audienceId), expiresOn: an.expiresOn || undefined } }); toast(`Published – ${r.recipients} people notified`); setAn(null); rAnns(); } catch (e: any) { toast(e.message, 'bad'); } }}>Publish</button>}>
          <Form value={an} onChange={setAn} fields={[{ k: 'title', label: 'Title', req: true, full: true }, { k: 'body', label: 'Message', type: 'textarea', req: true, full: true },
            { k: 'audience', label: 'Send to', type: 'select', empty: false, options: [['all', 'Everyone'], ['department', 'A department'], ['project', 'A project']] },
            ...(an.audience !== 'all' ? [{ k: 'audienceId', label: 'Which', type: 'select', num: true, options: (an.audience === 'department' ? deps : projects || []).map((x: any) => [x.id, x.name]) }] : []),
            { k: 'expiresOn', label: 'Show until (optional)', type: 'date' }, { k: 'pinned', label: 'Pin to top', type: 'check' }]} /></Modal>}
      </Page>
    </Shell>
  );
}

function StageForm({ c, onDone, onHire }: any) {
  const [s, setS] = useState<any>({ stage: STAGES[Math.min(STAGES.indexOf(c.stage) + 1, 3)], note: '', interviewAt: '', offeredSalary: c.offered_salary || '' });
  return (<div className="decide mt"><Form value={s} onChange={setS} fields={[{ k: 'stage', label: 'Move to', type: 'select', empty: false, options: [['screening', 'Screening'], ['interview', 'Interview'], ['offered', 'Offer made'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrawn']] },
    ...(s.stage === 'interview' ? [{ k: 'interviewAt', label: 'Interview date & time', type: 'datetime-local' }] : []), ...(s.stage === 'offered' ? [{ k: 'offeredSalary', label: 'Offered salary ₹', type: 'number' }] : []), { k: 'note', label: 'Note', full: true }]} />
    <div className="row"><button className="btn sm" onClick={() => act(() => api(`/recruitment/candidates/${c.id}/stage`, { body: { stage: s.stage, note: s.note || undefined, interviewAt: s.interviewAt ? new Date(s.interviewAt).toISOString() : undefined, offeredSalary: s.offeredSalary ? Number(s.offeredSalary) : undefined } }), 'Updated', toast, onDone)}>Save stage</button>
      {c.stage === 'offered' && <button className="btn primary sm" onClick={onHire}>Offer accepted – hire</button>}</div></div>);
}

function OnboardingDrawer({ emp, onClose }: any) {
  const [items, reload] = useLoad<any[]>(`/onboarding/${emp.id}`, [emp.id]); const [add, setAdd] = useState('');
  return (<Drawer title={`Onboarding – ${emp.full_name}`} sub={`Joined ${fmtD(emp.joining_date)}`} onClose={onClose}>
    {(items || []).map((i: any) => <label key={i.id} className="check" style={{ display: 'flex', padding: '8px 0', borderBottom: '1px solid var(--line)' }}><input type="checkbox" checked={!!i.done_at} onChange={(e) => act(() => api(`/onboarding/items/${i.id}`, { body: { done: e.target.checked } }), e.target.checked ? 'Done' : 'Re-opened', toast, reload)} />
      <span>{i.item}{i.done_at && <span className="small muted"> · {i.done_by_login} {fmtD(i.done_at)}</span>}</span></label>)}
    <div className="row mt"><input className="inp" value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Add an item" aria-label="New item" /><button className="btn sm" disabled={add.length < 3} onClick={() => act(() => api(`/onboarding/${emp.id}/items`, { body: { item: add } }), 'Added', toast, () => { setAdd(''); reload(); })}>Add</button></div>
  </Drawer>);
}

function ExitDrawer({ id, onClose, onChanged }: any) {
  const me = session()!.user;
  const [x, reload] = useLoad<any>(`/exits/${id}`, [id]);
  const [dec, setDec] = useState<any>(null); const [adj, setAdj] = useState<any[]>([]); const [pay, setPay] = useState<any>(null);
  if (!x) return <Drawer title="Loading…" onClose={onClose} />;
  const done = () => { reload(); onChanged(); };
  const post = (path: string, body: any, ok: string) => act(() => api(`/exits/${id}/${path}`, { body }), ok, toast, done);
  const blocking = x.clearance.filter((c: any) => c.blocking && c.status === 'pending');
  const o = x.outstanding;
  return (
    <Drawer title={`${x.full_name} (${x.code})`} sub={`${x.exit_type.replace('_', ' ')} · submitted ${fmtD(x.submitted_on)} · ${x.department || ''}`} onClose={onClose}>
      <div className="row mb"><Status s={x.status} /><Status s={x.employee_status} /></div>
      <KV cols={3} items={[['Requested last day', fmtD(x.requested_last_day)], ['Approved last day', fmtD(x.approved_last_day)], ['Notice', `${x.notice_days} days`]]} />
      <p className="small">“{x.reason}”</p>{x.decision_comment && <p className="small muted">HR: {x.decision_comment} ({x.decided_by_login})</p>}
      {x.status === 'submitted' && can('exits.manage') && <div className="decide"><b>Decision</b><div className="row mt"><button className="btn ok sm" onClick={() => setDec({ decision: 'accept', approvedLastDay: x.requested_last_day, comment: '' })}>Accept…</button><button className="btn bad sm" onClick={() => setDec({ decision: 'reject', comment: '' })}>Reject…</button>
        <button className="btn sm" onClick={() => post('withdraw', {}, 'Withdrawn')}>Withdraw</button></div></div>}
      <h3 className="mt">Outstanding</h3>
      <div className="kpis k4 tight"><div className="kpi"><b className={o.assets.length ? 'bad-t' : ''}>{o.assets.length}</b><span className="small muted">Assets not returned</span></div>
        <div className="kpi"><b>{inr(o.claimsPayable.reduce((s: number, c: any) => s + Number(c.payable), 0))}</b><span className="small muted">Claims payable to employee</span></div>
        <div className="kpi"><b>{inr(o.advances.reduce((s: number, a: any) => s + Number(a.outstanding), 0))}</b><span className="small muted">Advances outstanding</span></div>
        <div className="kpi"><b>{o.claimsOpen.length + o.leavePending.length}</b><span className="small muted">Claims / leave still in review</span></div></div>
      {['clearance', 'settlement'].includes(x.status) && <><div className="row between mt"><h3>Clearance</h3><button className="btn sm" onClick={() => post('refresh', {}, 'Checked again')}>Re-check</button></div>
        <Table search={false} rows={x.clearance} cols={[{ h: 'Item', render: (c: any) => <>{c.label}{!c.blocking && <span className="small muted"> (info)</span>}</> }, { h: 'Signed by', text: (c: any) => c.owner_role.replace('_', ' ') },
          { h: 'Status', render: (c: any) => <><Status s={c.status} />{c.by_login && <div className="small muted">{c.by_login}{c.note ? ` – ${c.note}` : ''}</div>}</> },
          { h: '', nosort: true, render: (c: any) => c.status === 'pending' && !c.item_key.startsWith('asset:') && !['claims', 'leave'].includes(c.item_key) && <div className="row nowrap"><button className="btn ok sm" onClick={() => act(() => api(`/exits/${id}/clearance/${c.id}`, { body: { status: 'cleared' } }), 'Cleared', toast, done)}>Clear</button>
            <button className="btn sm" onClick={() => { const n = prompt('Reason for waiving'); if (n) act(() => api(`/exits/${id}/clearance/${c.id}`, { body: { status: 'waived', note: n } }), 'Waived', toast, done); }}>Waive</button></div> }]} />
        <p className="small muted">Asset items clear themselves when the asset is received back in Assets. Claims and leave clear when nothing is waiting for review.</p></>}
      {['clearance', 'settlement'].includes(x.status) && <><h3 className="mt">Full & Final settlement</h3>
        {x.fnf ? <FnfTable f={x.fnf} /> : <p className="muted small">Not prepared yet.</p>}
        {can('exits.manage') && (!x.fnf || x.fnf.status === 'draft') && <div className="decide mt"><b>Manual adjustments</b> (notice pay, bonus, other recoveries – each needs a reason)
          {adj.map((a, i) => <div className="row mt" key={i}><select className="inp sm" value={a.kind} onChange={(e) => setAdj(adj.map((y, j) => (j === i ? { ...y, kind: e.target.value } : y)))} aria-label="Kind"><option value="earning">+ Earning</option><option value="deduction">− Deduction</option></select>
            <input className="inp sm" placeholder="Label" value={a.label} onChange={(e) => setAdj(adj.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} aria-label="Label" /><input className="inp sm" type="number" placeholder="₹" value={a.amount} onChange={(e) => setAdj(adj.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} aria-label="Amount" />
            <input className="inp sm grow" placeholder="Reason" value={a.reason} onChange={(e) => setAdj(adj.map((y, j) => (j === i ? { ...y, reason: e.target.value } : y)))} aria-label="Reason" /></div>)}
          <div className="row mt"><button className="btn sm" onClick={() => setAdj([...adj, { kind: 'earning', label: '', amount: '', reason: '' }])}>+ Adjustment</button>
            <button className="btn primary sm" onClick={() => post('fnf/prepare', { adjustments: adj.map((a) => ({ ...a, amount: Number(a.amount) })) }, 'Settlement calculated')}>{x.fnf ? 'Recalculate' : 'Calculate settlement'}</button></div></div>}
        {x.fnf?.status === 'draft' && can('fnf.approve') && <div className="decide mt">{blocking.length ? <div className="alert warn"><AlertTriangle size={16} />Clearance pending: {blocking.map((b: any) => b.label).join('; ')}</div> : null}
          {x.fnf.prepared_by === me.id ? <span className="small muted">You prepared this – another person must approve it.</span> : <button className="btn ok sm" disabled={blocking.length > 0} onClick={() => post('fnf/approve', {}, 'Settlement approved')}>Approve settlement</button>}</div>}
        {x.fnf?.status === 'approved' && can('fnf.pay') && <button className="btn primary sm mt" onClick={() => setPay({ paidOn: todayIST() < x.approved_last_day ? x.approved_last_day : todayIST(), method: 'bank_transfer', reference: '' })}>Record payment & close</button>}</>}
      {x.status === 'closed' && x.fnf && <><h3 className="mt">Full & Final settlement (paid)</h3><FnfTable f={x.fnf} /></>}
      {dec && <Modal title={dec.decision === 'accept' ? 'Accept exit' : 'Reject'} onClose={() => setDec(null)} footer={<button className="btn primary" onClick={async () => { if (await post('decide', { ...dec, comment: dec.comment || undefined }, dec.decision === 'accept' ? 'Accepted – clearance started' : 'Rejected')) setDec(null); }}>Save</button>}>
        <Form value={dec} onChange={setDec} cols={1} fields={[...(dec.decision === 'accept' ? [{ k: 'approvedLastDay', label: 'Last working day', type: 'date' }] : []), { k: 'comment', label: dec.decision === 'reject' ? 'Reason' : 'Comment', req: dec.decision === 'reject' }]} /></Modal>}
      {pay && <Modal title="Pay Full & Final" onClose={() => setPay(null)} footer={<button className="btn primary" onClick={async () => { if (await post('fnf/pay', { ...pay, reference: pay.reference || undefined }, 'Paid – employee marked Exited and login disabled')) setPay(null); }}>Pay & close</button>}>
        <p>Net payable <b>{inr(x.fnf.net)}</b></p>
        <Form value={pay} onChange={setPay} fields={[{ k: 'paidOn', label: 'Paid on', type: 'date' }, { k: 'method', label: 'Method', type: 'select', empty: false, options: [['bank_transfer', 'Bank transfer'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash']] }, { k: 'reference', label: 'UTR / cheque no.', full: true }]} />
        <p className="small muted">This closes advances, settles approved asset recoveries, pays approved claims, marks the employee Exited and disables the login. It cannot be undone.</p></Modal>}
    </Drawer>
  );
}

function FnfTable({ f }: any) {
  return (<><div className="row mb"><Status s={f.status} /><span className="small muted">prepared by {f.prepared_by_login} {fmtDT(f.prepared_at)}{f.approved_by_login ? ` · approved by ${f.approved_by_login}` : ''}{f.paid_on ? ` · paid ${fmtD(f.paid_on)} ${f.payment_reference || ''}` : ''}</span></div>
    <div className="table-wrap"><table className="t lines"><thead><tr><th>Item</th><th>How</th><th className="num">Amount</th></tr></thead><tbody>
      {f.lines.map((l: any, i: number) => <tr key={i}><td>{l.label}{l.manual && <Badge tone="muted">manual</Badge>}</td><td className="small muted">{l.detail}</td><td className={`num ${l.kind}`}>{l.kind === 'info' ? '—' : `${l.kind === 'deduction' ? '−' : '+'}${inr(l.amount)}`}</td></tr>)}
      <tr><td colSpan={2}><b>Earnings {inr(f.earnings)} · Deductions {inr(f.deductions)}</b></td><td className="num"><b>{inr(f.net)}</b></td></tr></tbody></table></div></>);
}
