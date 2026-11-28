'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, toast } from '@/components/ui';
import { Status } from '@/components/status';
import RequestDrawer, { durationText } from '@/components/RequestDrawer';
import { api, can, fmtD, thisMonth } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const FILTERS: Record<string, string> = { awaiting: 'awaitingMe=true', pending: 'status=pending', approved: 'status=approved', rejected: 'status=rejected', emergency: 'emergency=true', all: '' };
const APPROVERS = [['reporting_manager', 'Reporting Manager'], ['senior', 'Senior (manager’s manager)'], ['department_head', 'Department Head'], ['hr_manager', 'HR Manager'], ['company_head', 'Company Head'], ['super_admin', 'Super Admin'], ['employee', 'Specific employee']];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function Leave() {
  const [tab, setTab] = useState('awaiting');
  useEffect(() => { if (location.search.includes('emergency')) setTab('emergency'); }, []);
  const [rows, reload] = useLoad<any[]>(`/leave/requests?${FILTERS[tab] || ''}`, [tab]);
  const [month, setMonth] = useState(thisMonth());
  const [cal] = useLoad<any>(tab === 'calendar' ? `/leave/calendar?month=${month}` : null, [tab, month]);
  const [types, rTypes] = useLoad<any[]>('/leave/types'); const [flows, rFlows] = useLoad<any[]>('/leave/workflows'); const [emps] = useLoad<any>(can('employees.read') ? '/employees?pageSize=200' : null);
  const [deps] = useLoad<any[]>(can('org.read') ? '/departments' : null);
  const [balEmp, setBalEmp] = useState<number | ''>(''); const [bal] = useLoad<any[]>(balEmp ? `/leave/balances?employeeId=${balEmp}` : null, [balEmp]);
  const [open, setOpen] = useState<number | null>(null); const [t, setT] = useState<any>(null); const [w, setW] = useState<any>(null); const [adj, setAdj] = useState<any>(null);
  const cells = useMemo(() => { const [y, m] = month.split('-').map(Number); const n = new Date(Date.UTC(y, m, 0)).getUTCDate(); const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    return [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]; }, [month]);
  const isAdmin = can('rules.write');
  return (
    <Shell title="Leave & Approvals">
      <Page title="Leave, Approvals & Permissions" sub="Modules 10–12 · only the approver at the current stage can decide; others are informed only">
        <Tabs value={tab} onChange={setTab} tabs={[['awaiting', 'Awaiting me'], ['pending', 'All pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['emergency', 'Emergency'], ['all', 'All'], ['calendar', 'Calendar'], ['balances', 'Balances'],
          ...(isAdmin ? [['types', 'Leave types & policy'], ['workflows', 'Approval workflows']] : [])]} />
        {FILTERS[tab] !== undefined && <Card pad={false}><div className="pad"><Table rows={rows || []} onRow={(r: any) => setOpen(r.id)} empty="Nothing here" cols={[
          { h: 'Request', render: (r: any) => <><b>{r.request_no}</b><div className="small muted">{r.submitted_via}</div></>, text: (r: any) => r.request_no },
          { h: 'Employee', text: (r: any) => r.employee_name, render: (r: any) => <><b>{r.employee_name}</b><div className="small muted">{r.employee_code} · {r.department || ''}</div></> },
          { h: 'Type', render: (r: any) => <><span className="dot" style={{ background: r.color }} />{r.type_name}</>, text: (r: any) => r.type_name },
          { h: 'When', text: (r: any) => `${fmtD(r.start_date)}${r.end_date !== r.start_date ? ` → ${fmtD(r.end_date)}` : ''}`, sort: (r: any) => r.start_date }, { h: 'Duration', text: durationText },
          { h: 'Reason', key: 'reason' }, { h: 'Status', render: (r: any) => <Status s={r.status} emergency={r.is_emergency} />, text: (r: any) => r.status },
          { h: 'Decided by', text: (r: any) => r.decided_by_name || '—' }]} /></div></Card>}
        {tab === 'calendar' && <Card title={new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} right={<input type="month" className="inp sm" value={month} onChange={(e) => setMonth(e.target.value)} />}>
          <div className="cal">{DOW.map((d) => <div key={d} className="dow">{d}</div>)}{cells.map((d, i) => !d ? <div key={`b${i}`} /> : (
            <div key={d} className={`cell ${cal?.holidays.some((h: any) => h.holiday_date === d) ? 'off' : ''}`}><span className="num-d">{Number(d.slice(8))}</span>
              {cal?.holidays.filter((h: any) => h.holiday_date === d).map((h: any) => <span key={h.name} className="small muted">{h.name}</span>)}
              {(cal?.requests || []).filter((r: any) => r.start_date <= d && r.end_date >= d).slice(0, 4).map((r: any) => <button key={r.id} className="cal-ev" style={{ background: r.status === 'rejected' ? '#94A3B8' : r.color, opacity: r.status === 'approved' ? 1 : 0.6 }} onClick={() => setOpen(r.id)}>{r.is_emergency ? '🚨 ' : ''}{r.employee_name.split(' ')[0]} · {r.type_code}</button>)}
            </div>))}</div>
          <p className="small muted mt">Solid = approved · faded = pending · grey = rejected</p></Card>}
        {tab === 'balances' && <Card title="Leave balances" right={<div className="row">{emps && <select className="inp sm" value={balEmp} onChange={(e) => setBalEmp(Number(e.target.value) || '')}><option value="">Employee…</option>{emps.rows.map((e: any) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select>}
          {can('employees.write') && balEmp && <button className="btn sm" onClick={() => setAdj({ employeeId: balEmp, year: new Date().getFullYear(), days: 1, reason: '' })}>Adjust</button>}</div>}>
          {bal ? <Table search={false} rows={bal.map((b: any) => ({ ...b, id: b.leave_type_id }))} cols={[{ h: 'Leave', render: (b: any) => <><span className="dot" style={{ background: b.color }} />{b.name}</> }, { h: 'Opening', right: true, key: 'opening' }, { h: 'Adjusted', right: true, key: 'adjusted' }, { h: 'Used', right: true, key: 'used' }, { h: 'Pending', right: true, key: 'pending' }, { h: 'Available', right: true, render: (b: any) => <b>{b.available}</b> }]} /> : <p className="muted">Choose an employee.</p>}</Card>}
        {tab === 'types' && <Card right={<button className="btn primary" onClick={() => setT({ category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 0, allowHalfDay: true, allowHourly: false, requiresDocument: false, color: '#E06C37', isActive: true })}><Plus size={16} />Leave type</button>} title="Leave & permission types (salary treatment)">
          <Table rows={types || []} onRow={(x: any) => setT({ id: x.id, code: x.code, name: x.name, category: x.category, permissionKind: x.permission_kind || '', isPaid: x.is_paid, isEmergency: x.is_emergency, deductsBalance: x.deducts_balance, annualQuota: x.annual_quota, allowHalfDay: x.allow_half_day, allowHourly: x.allow_hourly, requiresDocument: x.requires_document, color: x.color, isActive: x.is_active })}
            cols={[{ h: 'Code', key: 'code' }, { h: 'Name', render: (x: any) => <><span className="dot" style={{ background: x.color }} />{x.name}</>, text: (x: any) => x.name }, { h: 'Category', key: 'category' }, { h: 'Salary', render: (x: any) => <Badge tone={x.is_paid ? 'ok' : 'bad'}>{x.is_paid ? 'Paid' : 'Unpaid'}</Badge> },
              { h: 'Uses balance', text: (x: any) => (x.deducts_balance ? 'Yes' : '—') }, { h: 'Yearly quota', right: true, key: 'annual_quota' }, { h: 'Options', text: (x: any) => [x.is_emergency && 'emergency', x.allow_half_day && 'half day', x.allow_hourly && 'hourly', x.requires_document && 'document'].filter(Boolean).join(', ') }, { h: 'Active', text: (x: any) => (x.is_active ? 'Yes' : 'No') }]} />
          <p className="small muted mt">When the balance runs out, extra days become unpaid if the employee’s rule allows it (otherwise the request is refused). Locked payroll months cannot be changed.</p></Card>}
        {tab === 'workflows' && <><div className="row mb"><button className="btn primary" onClick={() => setW({ name: '', scopeType: 'default', scopeId: '', leaveTypeIds: [], isEmergency: false, allowDirectAdmin: true, notifyRoles: ['hr_manager'], priority: 0, isActive: true, steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'all', isFinalAuthority: false }] })}><Plus size={16} />New workflow</button></div>
          <div className="grid g2">{(flows || []).map((f: any) => { const orders = [...new Set(f.steps.map((s: any) => s.step_order))] as number[]; return (
            <Card key={f.id} title={`${f.is_emergency ? '🚨 ' : ''}${f.name}`} right={<button className="btn sm" onClick={() => setW({ id: f.id, name: f.name, scopeType: f.scope_type, scopeId: f.scope_id || '', leaveTypeIds: (f.leave_type_ids || []).map(Number), isEmergency: f.is_emergency, allowDirectAdmin: f.allow_direct_admin, notifyRoles: f.notify_roles, priority: f.priority, isActive: f.is_active, steps: f.steps.map((s: any) => ({ stepOrder: s.step_order, approverType: s.approver_type, approverEmployeeId: s.approver_employee_id || undefined, parallelRule: s.parallel_rule, isFinalAuthority: s.is_final_authority })) })}>Edit</button>}>
              <p className="small muted">Applies to: {f.scope_type}{f.scope_id ? ` #${f.scope_id}` : ''} · {f.leave_type_ids?.length ? `${f.leave_type_ids.length} type(s)` : 'all types'} · priority {f.priority}{f.is_active ? '' : ' · inactive'}</p>
              <div className="flow">{orders.map((o, i) => <React.Fragment key={o}>{i > 0 && <span className="arrow">→</span>}<div className="flow-step"><span className="small muted">Stage {o}{f.steps.filter((s: any) => s.step_order === o).length > 1 ? ' · parallel' : ''}</span>
                {f.steps.filter((s: any) => s.step_order === o).map((s: any) => <b key={s.id}>{(APPROVERS.find((a) => a[0] === s.approver_type) || [])[1]}{s.is_final_authority ? ' ✓' : ''}</b>)}</div></React.Fragment>)}</div>
              <p className="small mt"><b>Informed only:</b> {f.notify_roles.join(', ') || '—'} · direct admin decision {f.allow_direct_admin ? 'allowed' : 'off'}</p></Card>); })}</div></>}
        {open && <RequestDrawer id={open} onClose={() => setOpen(null)} onChanged={reload} />}
        {t && <Modal title={t.id ? `Edit ${t.code}` : 'New leave / permission type'} wide onClose={() => setT(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { ...t, annualQuota: Number(t.annualQuota), permissionKind: t.category === 'permission' ? t.permissionKind : null }; delete body.id;
          if (await act(() => (t.id ? api(`/leave/types/${t.id}`, { method: 'PUT', body }) : api('/leave/types', { body })), 'Saved', toast, rTypes)) setT(null);
        }}>Save</button>}><Form value={t} onChange={setT} cols={3} fields={[{ k: 'code', label: 'Code (CAPS)', req: true }, { k: 'name', label: 'Name', req: true }, { k: 'category', label: 'Category', type: 'select', empty: false, options: [['leave', 'Leave'], ['permission', 'Attendance permission'], ['wfh', 'Work from home']] },
          ...(t.category === 'permission' ? [{ k: 'permissionKind', label: 'Permission kind', type: 'select', options: [['late_coming', 'Late coming'], ['early_going', 'Early going'], ['short_break', 'Short break'], ['hourly', 'Hourly'], ['other', 'Other']] }] : []),
          { k: 'annualQuota', label: 'Yearly quota (days)', type: 'number' }, { k: 'color', label: 'Colour', type: 'color' }, { k: 'isPaid', label: 'Paid (no salary deduction)', type: 'check' }, { k: 'deductsBalance', label: 'Deducts leave balance', type: 'check' },
          { k: 'isEmergency', label: 'Emergency leave', type: 'check' }, { k: 'allowHalfDay', label: 'Half day allowed', type: 'check' }, { k: 'allowHourly', label: 'Hourly allowed', type: 'check' }, { k: 'requiresDocument', label: 'Document required', type: 'check' }, { k: 'isActive', label: 'Active', type: 'check' }]} /></Modal>}
        {w && <Modal title={w.id ? 'Edit workflow' : 'New workflow'} wide onClose={() => setW(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { ...w, scopeId: w.scopeType === 'default' ? null : Number(w.scopeId) || null, priority: Number(w.priority) || 0, steps: w.steps.map((s: any) => ({ ...s, stepOrder: Number(s.stepOrder), approverEmployeeId: s.approverType === 'employee' ? Number(s.approverEmployeeId) : undefined })) }; delete body.id;
          if (await act(() => (w.id ? api(`/leave/workflows/${w.id}`, { method: 'PUT', body }) : api('/leave/workflows', { body })), 'Workflow saved', toast, rFlows)) setW(null);
        }}>Save</button>}>
          <Form value={w} onChange={setW} cols={3} fields={[{ k: 'name', label: 'Name', req: true }, { k: 'scopeType', label: 'Applies to', type: 'select', empty: false, options: [['default', 'Everyone'], ['department', 'Department'], ['employee', 'Employee'], ['reporting_manager', 'Team of manager'], ['designation', 'Designation'], ['project', 'Project'], ['site', 'Site']] },
            ...(w.scopeType !== 'default' ? [{ k: 'scopeId', label: 'Which one', type: 'select', num: true, options: (w.scopeType === 'department' ? (deps || []).map((d: any) => [d.id, d.name]) : (emps?.rows || []).map((e: any) => [e.id, e.full_name])) }] : []),
            { k: 'priority', label: 'Priority', type: 'number' }, { k: 'isEmergency', label: 'Emergency workflow (all alerted at once)', type: 'check' }, { k: 'allowDirectAdmin', label: 'Allow Super Admin direct decision', type: 'check' }, { k: 'isActive', label: 'Active', type: 'check' }]} />
          <label className="lbl">Only for these types (none = all)</label>
          <div className="chips">{(types || []).map((x: any) => <button type="button" key={x.id} className={`chip ${w.leaveTypeIds.includes(x.id) ? 'on' : ''}`} onClick={() => setW({ ...w, leaveTypeIds: w.leaveTypeIds.includes(x.id) ? w.leaveTypeIds.filter((y: number) => y !== x.id) : [...w.leaveTypeIds, x.id] })}>{x.name}</button>)}</div>
          <h3 className="mt">Approval steps</h3><p className="small muted">Same stage number = parallel · higher number = next in sequence · “final” closes the request.</p>
          {w.steps.map((s: any, i: number) => { const up = (k: string, v: any) => setW({ ...w, steps: w.steps.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) }); return (
            <div key={i} className="row mb"><input className="inp" style={{ width: 70 }} type="number" min={1} max={10} value={s.stepOrder} onChange={(e) => up('stepOrder', e.target.value)} aria-label="Stage" />
              <select className="inp" value={s.approverType} onChange={(e) => up('approverType', e.target.value)}>{APPROVERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              {s.approverType === 'employee' && <select className="inp" value={s.approverEmployeeId || ''} onChange={(e) => up('approverEmployeeId', e.target.value)}><option value="">Employee…</option>{(emps?.rows || []).map((e: any) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select>}
              <select className="inp" value={s.parallelRule} onChange={(e) => up('parallelRule', e.target.value)}><option value="all">All must approve</option><option value="any">Any one</option></select>
              <label className="check"><input type="checkbox" checked={s.isFinalAuthority} onChange={(e) => up('isFinalAuthority', e.target.checked)} />Final</label>
              <button type="button" className="btn sm" onClick={() => setW({ ...w, steps: w.steps.filter((_: any, j: number) => j !== i) })}>Remove</button></div>); })}
          <button type="button" className="btn sm" onClick={() => setW({ ...w, steps: [...w.steps, { stepOrder: (Number(w.steps.at(-1)?.stepOrder) || 0) + 1, approverType: 'hr_manager', parallelRule: 'all', isFinalAuthority: false }] })}>+ Add step</button>
          <h3 className="mt">Informed only (no approval rights)</h3>
          <div className="chips">{[['hr_manager', 'HR'], ['super_admin', 'Super Admin'], ['accountant', 'Accountant'], ['site_manager', 'Site Managers'], ['department_head', 'Department Heads']].map(([k, l]) => <button type="button" key={k} className={`chip ${w.notifyRoles.includes(k) ? 'on' : ''}`} onClick={() => setW({ ...w, notifyRoles: w.notifyRoles.includes(k) ? w.notifyRoles.filter((x: string) => x !== k) : [...w.notifyRoles, k] })}>{l}</button>)}</div>
        </Modal>}
        {adj && <Modal title="Adjust leave balance" onClose={() => setAdj(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/leave/balances/adjust', { body: { ...adj, leaveTypeId: Number(adj.leaveTypeId), days: Number(adj.days), year: Number(adj.year) } }), 'Balance adjusted', toast, () => setBalEmp(adj.employeeId))) setAdj(null); }}>Save</button>}>
          <Form value={adj} onChange={setAdj} fields={[{ k: 'leaveTypeId', label: 'Leave type', type: 'select', num: true, options: (types || []).filter((x: any) => x.deducts_balance).map((x: any) => [x.id, x.name]) }, { k: 'year', label: 'Year', type: 'number' }, { k: 'days', label: 'Days (+ add / − remove)', type: 'number', step: '0.5' }, { k: 'reason', label: 'Reason', req: true, full: true }]} /></Modal>}
      </Page>
    </Shell>
  );
}
