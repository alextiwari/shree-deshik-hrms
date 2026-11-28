'use client';
import React, { useState } from 'react';
import { Plus, FileDown, Upload } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, Drawer, KV, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, download, fmtD, fmtDT, inr, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const COND = [['new', 'New'], ['good', 'Good'], ['fair', 'Fair'], ['damaged', 'Damaged'], ['not_working', 'Not working']];
export default function Assets() {
  const [tab, setTab] = useState('inventory');
  const [status, setStatus] = useState('');
  const [rows, reload] = useLoad<any[]>(`/assets${status ? `?status=${status}` : ''}`, [status]);
  const [sum, rSum] = useLoad<any>('/assets/summary');
  const [cats, rCats] = useLoad<any[]>('/assets/categories');
  const [un] = useLoad<any[]>(tab === 'unreturned' ? '/assets/reports/unreturned' : null, [tab]);
  const [recs, rRecs] = useLoad<any[]>(tab === 'recoveries' ? '/assets/recoveries' : null, [tab]);
  const [emps] = useLoad<any>('/employees?pageSize=200'); const [projects] = useLoad<any[]>('/projects');
  const [open, setOpen] = useState<number | null>(null); const [form, setForm] = useState<any>(null); const [cat, setCat] = useState<any>(null);
  const [dec, setDec] = useState<any>(null);
  const write = can('assets.write');
  const refresh = () => { reload(); rSum(); };
  const st = (k: string) => sum?.byStatus.find((x: any) => x.status === k)?.n || 0;
  return (
    <Shell title="Assets & Inventory">
      <Page title="Assets & Inventory" sub="Modules 13–14 · issue, acknowledgement, transfer, return, repair and exit clearance"
        actions={write && <button className="btn primary" onClick={() => setForm({ condition: 'new' })}><Plus size={16} />Add asset</button>}>
        {sum && <div className="kpis k4">
          <button className="kpi" onClick={() => { setTab('inventory'); setStatus('in_stock'); }}><b>{st('in_stock')}</b><span className="small muted">In stock</span></button>
          <button className="kpi" onClick={() => { setTab('inventory'); setStatus('assigned'); }}><b>{st('assigned')}</b><span className="small muted">With employees · {sum.unacknowledged} not acknowledged</span></button>
          <button className="kpi" onClick={() => { setTab('inventory'); setStatus('in_repair'); }}><b>{st('in_repair')}</b><span className="small muted">In repair · {sum.warrantyExpiring30} warranty ending in 30 days</span></button>
          <button className="kpi" onClick={() => setTab('recoveries')}><b className={sum.recoveriesPending ? 'bad-t' : ''}>{sum.recoveriesPending}</b><span className="small muted">Recoveries waiting for decision</span></button></div>}
        <Tabs value={tab} onChange={setTab} tabs={[['inventory', 'Inventory'], ['unreturned', 'Unreturned / exit'], ['recoveries', 'Damage & loss recovery'], ['categories', 'Categories']]} />
        {tab === 'inventory' && <Card pad={false}><div className="pad">
          <div className="chips">{[['', 'All'], ['in_stock', 'In stock'], ['assigned', 'Assigned'], ['in_repair', 'In repair'], ['retired', 'Retired'], ['lost', 'Lost']].map(([k, l]) => <button key={k} className={`chip ${status === k ? 'on' : ''}`} onClick={() => setStatus(k)}>{l}</button>)}</div>
          <Table rows={rows || []} onRow={(r: any) => setOpen(r.id)} filters={[{ key: 'c', label: 'Category', get: (r: any) => r.category }]} cols={[
            { h: 'Asset', text: (r: any) => `${r.asset_code} ${r.name}`, render: (r: any) => <><b>{r.asset_code}</b> {r.name}<div className="small muted">{[r.brand, r.model, r.serial_no && `SN ${r.serial_no}`, r.imei && `IMEI ${r.imei}`].filter(Boolean).join(' · ')}</div></> },
            { h: 'Category', key: 'category' }, { h: 'Status', render: (r: any) => <Status s={r.status} />, text: (r: any) => r.status },
            { h: 'With', text: (r: any) => r.holder_name || '—', render: (r: any) => r.holder_name ? <>{r.holder_name}{r.acknowledged === false && <Badge tone="warn">not acknowledged</Badge>}</> : '—' },
            { h: 'Condition', key: 'condition' }, { h: 'Project', text: (r: any) => r.project_name || '—' },
            { h: 'Warranty', text: (r: any) => fmtD(r.warranty_until), sort: (r: any) => r.warranty_until || '' }, { h: 'Cost', right: true, text: (r: any) => inr(r.purchase_cost), sort: (r: any) => Number(r.purchase_cost) }]} /></div></Card>}
        {tab === 'unreturned' && <Card title="Assets still with people who are leaving, or past their return date"><Table rows={(un || []).map((x: any) => ({ ...x, id: x.assignment_id }))} onRow={(r: any) => setOpen(r.asset_id)} empty="Nothing outstanding 🎉" cols={[
          { h: 'Employee', text: (r: any) => `${r.full_name} (${r.code})` }, { h: 'Status', render: (r: any) => <Status s={r.employee_status} /> }, { h: 'Asset', text: (r: any) => `${r.asset_code} ${r.name}` },
          { h: 'Issued', text: (r: any) => fmtD(r.issued_on) }, { h: 'Why listed', render: (r: any) => <Badge tone={r.reason === 'leaving' ? 'bad' : 'warn'}>{r.reason === 'leaving' ? `Leaving ${fmtD(r.approved_last_day || r.requested_last_day)}` : `Return was due ${fmtD(r.expected_return)}`}</Badge> },
          { h: 'Value', right: true, text: (r: any) => inr(r.purchase_cost) }]} /></Card>}
        {tab === 'recoveries' && <Card title="Proposed recoveries" right={<span className="small muted">A recovery is never automatic: someone other than the proposer, with authority, approves or waives it. Approved amounts are settled in Full & Final.</span>}>
          <Table rows={recs || []} empty="No recovery waiting" cols={[{ h: 'Employee', text: (r: any) => `${r.full_name} (${r.code})` }, { h: 'Asset', text: (r: any) => `${r.asset_code} ${r.asset_name}` },
            { h: 'Proposed', right: true, text: (r: any) => inr(r.recovery_amount) }, { h: 'Reason', key: 'recovery_reason' }, { h: 'Proposed by', key: 'proposed_by_login' },
            ...(can('assets.recovery.decide') ? [{ h: '', nosort: true, render: (r: any) => <button className="btn sm" onClick={() => setDec({ id: r.id, decision: 'approve', amount: r.recovery_amount, max: r.recovery_amount, comment: '' })}>Decide</button> }] : [])]} /></Card>}
        {tab === 'categories' && <Card right={write && <button className="btn" onClick={() => setCat({ isActive: true })}><Plus size={16} />Category</button>}>
          <Table search={false} rows={cats || []} onRow={(c: any) => write && setCat({ id: c.id, name: c.name, trackImei: c.track_imei, isActive: c.is_active })} cols={[{ h: 'Category', key: 'name' }, { h: 'IMEI / serial required', text: (c: any) => (c.track_imei ? 'Yes' : '—') }, { h: 'Active', text: (c: any) => (c.is_active ? 'Yes' : 'No') },
            { h: 'Assets', right: true, text: (c: any) => sum?.byCategory.find((x: any) => x.name === c.name)?.n ?? 0 }, { h: 'Assigned', right: true, text: (c: any) => sum?.byCategory.find((x: any) => x.name === c.name)?.assigned ?? 0 }]} /></Card>}
        {open && <AssetDrawer id={open} emps={emps?.rows || []} onClose={() => setOpen(null)} onChanged={refresh} onEdit={(a: any) => setForm({ id: a.id, categoryId: a.category_id, name: a.name, brand: a.brand, model: a.model, serialNo: a.serial_no, imei: a.imei, purchaseDate: a.purchase_date, purchaseCost: a.purchase_cost, vendor: a.vendor, warrantyUntil: a.warranty_until, condition: a.condition, projectId: a.project_id || '', notes: a.notes })} />}
        {form && <Modal wide title={form.id ? 'Edit asset' : 'Add asset'} onClose={() => setForm(null)} footer={<button className="btn primary" onClick={async () => {
          const body: any = { ...form }; delete body.id; Object.keys(body).forEach((k) => (body[k] === '' || body[k] == null) && delete body[k]);
          if (await act(() => (form.id ? api(`/assets/${form.id}`, { method: 'PUT', body }) : api('/assets', { body })), 'Saved', toast, refresh)) setForm(null);
        }}>Save</button>}><Form value={form} onChange={setForm} cols={3} fields={[{ k: 'categoryId', label: 'Category', type: 'select', num: true, req: true, options: (cats || []).filter((c: any) => c.is_active).map((c: any) => [c.id, c.name]) },
          { k: 'name', label: 'Name', req: true }, { k: 'brand', label: 'Brand' }, { k: 'model', label: 'Model' }, { k: 'serialNo', label: 'Serial no.' }, { k: 'imei', label: 'IMEI (phones / SIM devices)' },
          { k: 'purchaseDate', label: 'Purchase date', type: 'date' }, { k: 'purchaseCost', label: 'Purchase cost ₹', type: 'number' }, { k: 'vendor', label: 'Vendor' }, { k: 'warrantyUntil', label: 'Warranty until', type: 'date' },
          { k: 'condition', label: 'Condition', type: 'select', empty: false, options: COND }, { k: 'projectId', label: 'Project (if kept at a site)', type: 'select', num: true, options: (projects || []).map((p: any) => [p.id, p.name]) },
          { k: 'notes', label: 'Notes', type: 'textarea', full: true }]} /></Modal>}
        {cat && <Modal title={cat.id ? 'Edit category' : 'New category'} onClose={() => setCat(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => (cat.id ? api(`/assets/categories/${cat.id}`, { method: 'PUT', body: { name: cat.name, trackImei: !!cat.trackImei, isActive: !!cat.isActive } }) : api('/assets/categories', { body: { name: cat.name, trackImei: !!cat.trackImei } })), 'Saved', toast, rCats)) setCat(null); }}>Save</button>}>
          <Form value={cat} onChange={setCat} cols={1} fields={[{ k: 'name', label: 'Name (e.g. Laptop, Mobile, SIM, Vehicle, ID card, Tools)', req: true }, { k: 'trackImei', label: 'Needs IMEI or serial number', type: 'check' }, { k: 'isActive', label: 'Active', type: 'check' }]} /></Modal>}
        {dec && <Modal title="Recovery decision" onClose={() => setDec(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/assets/assignments/${dec.id}/recovery`, { body: { decision: dec.decision, comment: dec.comment, amount: dec.decision === 'approve' ? Number(dec.amount) : undefined } }), 'Decision recorded – employee informed', toast, () => { rRecs(); rSum(); })) setDec(null); }}>Save decision</button>}>
          <div className="alert warn">Deductions from wages for damage or loss are allowed only within the limits of applicable law and after the employee has been heard. Record the basis below.</div>
          <Form value={dec} onChange={setDec} cols={1} fields={[{ k: 'decision', label: 'Decision', type: 'select', empty: false, options: [['approve', 'Approve recovery'], ['waive', 'Waive (no recovery)']] },
            ...(dec.decision === 'approve' ? [{ k: 'amount', label: `Amount ₹ (max ${inr(dec.max)})`, type: 'number' }] : []), { k: 'comment', label: 'Reason / basis', type: 'textarea', req: true }]} /></Modal>}
      </Page>
    </Shell>
  );
}

function AssetDrawer({ id, emps, onClose, onChanged, onEdit }: any) {
  const [a, reload] = useLoad<any>(`/assets/${id}`, [id]);
  const [m, setM] = useState<any>(null);
  const write = can('assets.write');
  if (!a) return <Drawer title="Loading…" onClose={onClose} />;
  const open = a.assignments.find((x: any) => !x.returned_on && !x.closed_reason);
  const done = () => { reload(); onChanged(); setM(null); };
  const send = (path: string, body: any, ok: string) => act(() => api(`/assets/${id}/${path}`, { body }), ok, toast, done);
  return (
    <Drawer title={`${a.asset_code} · ${a.name}`} sub={a.category} onClose={onClose}>
      <div className="row mb"><Status s={a.status} /><Badge tone="muted">{a.condition}</Badge>{a.holder_name && <span className="small">with <b>{a.holder_name}</b></span>}</div>
      <KV cols={3} items={[['Brand / model', [a.brand, a.model].filter(Boolean).join(' ') || '—'], ['Serial', a.serial_no], ['IMEI', a.imei], ['Purchased', fmtD(a.purchase_date)], ['Cost', inr(a.purchase_cost)], ['Vendor', a.vendor],
        ['Warranty until', fmtD(a.warranty_until)], ['Project / site', [a.project_name, a.site_name].filter(Boolean).join(' · ') || '—'], ['Repair cost so far', inr(a.repairCost)]]} />
      {write && <div className="row mt wrap">
        {a.status === 'in_stock' && <button className="btn primary sm" onClick={() => setM({ k: 'issue', employeeId: '', condition: a.condition === 'new' ? 'new' : 'good', issuedOn: todayIST() })}>Issue to employee</button>}
        {a.status === 'assigned' && <><button className="btn sm" onClick={() => setM({ k: 'transfer', employeeId: '', condition: a.condition, issuedOn: todayIST() })}>Transfer</button>
          <button className="btn primary sm" onClick={() => setM({ k: 'return', condition: 'good', returnedOn: todayIST() })}>Receive back</button></>}
        {['in_stock', 'in_repair'].includes(a.status) && <button className="btn sm" onClick={() => setM({ k: 'repair', action: a.status === 'in_repair' ? 'in' : 'out', note: '', condition: 'good' })}>{a.status === 'in_repair' ? 'Back from repair' : 'Send for repair'}</button>}
        {!['retired', 'lost'].includes(a.status) && <button className="btn sm" onClick={() => setM({ k: 'lost', note: '' })}>Mark lost</button>}
        {['in_stock', 'in_repair'].includes(a.status) && <button className="btn sm" onClick={() => setM({ k: 'retire', note: '' })}>Retire</button>}
        <button className="btn sm" onClick={() => onEdit(a)}>Edit</button>
        <label className="btn sm"><Upload size={14} />Invoice<input hidden type="file" accept=".pdf,image/png,image/jpeg" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); await act(() => api(`/assets/${id}/invoice`, { form: fd }), 'Invoice saved', toast, done); }} /></label>
      </div>}
      {a.invoice_name && <button className="file mt" onClick={() => download(`/assets/${id}/invoice`, a.invoice_name).catch((e) => toast(e.message, 'bad'))}><FileDown size={16} /><span>{a.invoice_name}</span></button>}
      {open && !open.acknowledged_at && <div className="alert warn mt">Waiting for {open.full_name} to acknowledge receipt in the app.</div>}
      <h3 className="mt">Custody history</h3>
      <Table search={false} rows={a.assignments} empty="Never issued" cols={[{ h: 'Employee', text: (x: any) => x.full_name }, { h: 'Issued', text: (x: any) => `${fmtD(x.issued_on)} · ${x.issue_condition}` },
        { h: 'Acknowledged', text: (x: any) => (x.acknowledged_at ? fmtDT(x.acknowledged_at) : '—') }, { h: 'Closed', text: (x: any) => (x.closed_reason ? `${x.closed_reason} ${fmtD(x.returned_on)} · ${x.return_condition || ''}` : 'Open') },
        { h: 'Recovery', render: (x: any) => (x.recovery_status === 'none' ? '—' : <><Status s={x.recovery_status} /> {inr(x.recovery_amount)}</>) }]} />
      <h3 className="mt">Events</h3>
      <ul className="chain">{a.events.map((e: any) => <li key={e.id} className="approved"><b>{e.event.replace(/_/g, ' ')}</b> · {e.login} · <span className="small muted">{fmtDT(e.at)}</span>
        {e.cost != null && <span className="small"> · {inr(e.cost)}</span>}{e.detail?.note && <div className="small">{e.detail.note}</div>}</li>)}</ul>
      {m && <Modal title={{ issue: 'Issue asset', transfer: 'Transfer to another employee', return: 'Receive asset back', repair: m.action === 'out' ? 'Send for repair' : 'Back from repair', lost: 'Mark as lost', retire: 'Retire asset' }[m.k as string]} onClose={() => setM(null)}
        footer={<button className="btn primary" onClick={() => {
          const { k, ...b } = m; Object.keys(b).forEach((x) => (b[x] === '' || b[x] == null) && delete b[x]);
          if (b.recoveryAmount) b.recoveryAmount = Number(b.recoveryAmount); if (b.cost) b.cost = Number(b.cost);
          send(k, b, 'Saved');
        }}>Save</button>}>
        {['issue', 'transfer'].includes(m.k) && <Form value={m} onChange={setM} fields={[{ k: 'employeeId', label: 'Employee', type: 'select', num: true, req: true, options: emps.filter((e: any) => e.status !== 'Exited').map((e: any) => [e.id, `${e.full_name} (${e.code})`]) },
          { k: 'issuedOn', label: 'Date', type: 'date' }, { k: 'condition', label: 'Condition when issued', type: 'select', empty: false, options: COND }, { k: 'expectedReturn', label: 'Return by (optional)', type: 'date' }, { k: 'note', label: 'Note (accessories etc.)', full: true }]} />}
        {m.k === 'return' && <><Form value={m} onChange={setM} fields={[{ k: 'returnedOn', label: 'Date received', type: 'date' }, { k: 'condition', label: 'Condition', type: 'select', empty: false, options: COND },
          { k: 'nextStatus', label: 'Then', type: 'select', options: [['in_stock', 'Back to stock'], ['in_repair', 'Send to repair'], ['retired', 'Retire']] }, { k: 'note', label: 'Note' },
          { k: 'recoveryAmount', label: 'Propose recovery ₹ (optional)', type: 'number' }, { k: 'recoveryReason', label: 'Recovery reason', full: true }]} />
          <p className="small muted">A proposed recovery is only a proposal – management decides it under “Damage & loss recovery”.</p></>}
        {m.k === 'repair' && <Form value={m} onChange={setM} fields={[{ k: 'vendor', label: 'Repair vendor' }, { k: 'cost', label: 'Cost ₹', type: 'number' }, ...(m.action === 'in' ? [{ k: 'condition', label: 'Condition after repair', type: 'select', empty: false, options: COND }] : []), { k: 'note', label: 'What was done / problem', req: true, full: true }]} />}
        {m.k === 'lost' && <Form value={m} onChange={setM} fields={[{ k: 'note', label: 'What happened', req: true, full: true }, ...(open ? [{ k: 'recoveryAmount', label: 'Propose recovery ₹ (optional)', type: 'number' }, { k: 'recoveryReason', label: 'Recovery reason' }] : [])]} />}
        {m.k === 'retire' && <Form value={m} onChange={setM} cols={1} fields={[{ k: 'note', label: 'Reason (scrapped, sold…)' }]} />}
      </Modal>}
    </Drawer>
  );
}
