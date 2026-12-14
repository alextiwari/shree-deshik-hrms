'use client';
/** Old ideas batch B: overtime approval (#16), incentives & bonus (#18), WhatsApp payslips + PF / ESI / PT / TDS (#10, #22), F&F statement (#20). */
import { useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { download, fmtDate, fmtDT, get, hm, inr, post, put, thisPeriod } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const nextPeriod = () => { const d = new Date(thisPeriod() + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7); };

// ---------------------------------------------------------------- #16 overtime approval
export function OvertimePage() {
  const { can } = useApp(); const toast = useToast();
  const [m, setM] = useState(thisPeriod()); const [st, setSt] = useState('pending'); const [sel, setSel] = useState<number[]>([]); const [rej, setRej] = useState<number[] | null>(null); const [note, setNote] = useState(''); const [edit, setEdit] = useState<any>(null);
  const l = useLoad<any>(`/overtime?month=${m}&status=${st}`, [m, st]); const rows: any[] = l.data?.rows ?? [];
  const decide = async (ids: number[], decision: string, extra: any = {}) => { try { const r = await post('/overtime/decide', { ids, decision, ...extra }); toast(`${r.done} saved`); setSel([]); setRej(null); setNote(''); setEdit(null); l.reload(); } catch (e: any) { toast(e.message); } };
  const open = rows.filter(r => !r.closed && !r.ot_status);
  return <>
    <PageHead title="Overtime approval" sub="Employees give a reason when they work after shift. Their manager or HR approves – only approved minutes are paid in salary.">
      {(can('settings.manage') || can('policies.manage')) && l.data && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!l.data.needs_approval} onChange={async e => { try { await put('/overtime/settings', { needs_approval: e.target.checked }); toast('Saved'); l.reload(); } catch (x: any) { toast(x.message); } }} />Overtime needs approval</label>}
    </PageHead>
    {l.data && !l.data.needs_approval && <div className="warn mb">Approval is switched off: all overtime with a reason is paid. Tick “Overtime needs approval” to pay only approved overtime.</div>}
    <ErrorBox e={l.error} />
    <div className="card"><div className="card-b">
      <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Tabs tabs={[['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Not approved'], ['all', 'All']]} value={st} onChange={v => { setSt(v); setSel([]); }} />
        <input type="month" value={m} onChange={e => setM(e.target.value)} />
        {sel.length > 0 && <><button className="btn primary" onClick={() => decide(sel, 'approved')}><I.Check size={14} />{`Approve ${sel.length}`}</button><button className="btn" onClick={() => setRej(sel)}><I.X size={14} />Not approve</button></>}
      </div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr>
        <th style={{ width: 30 }}>{st === 'pending' && open.length > 0 && <input type="checkbox" checked={sel.length === open.length} onChange={e => setSel(e.target.checked ? open.map(r => r.id) : [])} />}</th>
        <th>Date</th><th>Employee</th><th>Overtime</th><th>Reason</th><th>Status</th><th></th></tr></thead><tbody>
        {rows.map(r => <tr key={r.id}>
          <td>{!r.closed && !r.ot_status && <input type="checkbox" checked={sel.includes(r.id)} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(x => x !== r.id))} />}</td>
          <td>{fmtDate(r.work_date)}</td><td><b>{r.name}</b><div className="small muted">{r.employee_code} · {r.department ?? ''}</div></td>
          <td>{hm(r.overtime_minutes)}{r.ot_status === 'approved' && r.ot_approved_minutes !== r.overtime_minutes && <div className="small muted">{`paid ${hm(r.ot_approved_minutes)}`}</div>}</td>
          <td className="small">{r.ot_reason}</td>
          <td>{r.ot_status === 'approved' ? <Badge c="b-green">Approved</Badge> : r.ot_status === 'rejected' ? <Badge c="b-red">Not approved</Badge> : <Badge c="b-yellow">Waiting</Badge>}{r.ot_note && <div className="small muted">{r.ot_note}</div>}{r.decided_by && <div className="small muted">{`${r.decided_by} · ${fmtDT(r.ot_decided_at)}`}</div>}</td>
          <td style={{ whiteSpace: 'nowrap' }}>{r.closed ? <span className="small muted">Salary final</span> : <>
            <button className="btn sm" onClick={() => setEdit({ ...r, minutes: r.ot_approved_minutes ?? r.overtime_minutes })}><I.Clock size={13} />Minutes</button>
            {r.ot_status !== 'approved' && <button className="btn sm" onClick={() => decide([r.id], 'approved')}><I.Check size={13} /></button>}
            {r.ot_status !== 'rejected' && <button className="btn sm" onClick={() => setRej([r.id])}><I.X size={13} /></button>}</>}</td></tr>)}
        {l.data && !rows.length && <tr><td colSpan={7} className="muted">Nothing here.</td></tr>}
      </tbody></table></div></div></div>
    {rej && <Modal title="Not approve overtime" onClose={() => setRej(null)} footer={<button className="btn primary" disabled={!note.trim()} onClick={() => decide(rej, 'rejected', { note })}>Save</button>}>
      <label>Why? (the employee will see this)</label><textarea value={note} onChange={e => setNote(e.target.value)} rows={3} style={{ width: '100%' }} /></Modal>}
    {edit && <Modal title={`Approve part of the overtime · ${edit.name}`} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={() => decide([edit.id], 'approved', { minutes: Number(edit.minutes), note: edit.note || undefined })}>Approve</button>}>
      <div className="small muted mb">{`Worked overtime: ${hm(edit.overtime_minutes)}`}</div>
      <label>Minutes to pay</label><input type="number" min={0} max={edit.overtime_minutes} value={edit.minutes} onChange={e => setEdit({ ...edit, minutes: e.target.value })} />
      <label className="mt">Note</label><input value={edit.note ?? ''} onChange={e => setEdit({ ...edit, note: e.target.value })} /></Modal>}
  </>;
}

// ---------------------------------------------------------------- #18 incentives & bonus
export function IncentivesPage() {
  const [tab, setTab] = useState('entries');
  return <>
    <PageHead title="Incentives & bonus" sub="Sales incentive rules (set by you), earned incentives and festival bonus. Approved amounts go into the chosen salary month." />
    <Tabs tabs={[['entries', 'Earned incentives'], ['rules', 'Incentive rules'], ['bonus', 'Bonus']]} value={tab} onChange={setTab} />
    <div className="mt">{tab === 'entries' ? <Entries /> : tab === 'rules' ? <Rules /> : <Bonus />}</div>
  </>;
}

function Entries() {
  const { can } = useApp(); const toast = useToast(); const [st, setSt] = useState('pending'); const l = useLoad<any[]>(`/incentives?status=${st}`, [st]);
  const [sel, setSel] = useState<number[]>([]); const [period, setPeriod] = useState(nextPeriod()); const [rej, setRej] = useState(''); const [askRej, setAskRej] = useState(false);
  const rows = l.data ?? [];
  const scan = async () => { try { const r = await post('/incentives/scan'); toast(`${r.added} new`); l.reload(); } catch (e: any) { toast(e.message); } };
  const decide = async (decision: string) => { try { const r = await post('/incentives/decide', { ids: sel, decision, period: decision === 'approved' ? period : undefined, note: rej || undefined }); toast(`${r.done} saved`); setSel([]); setAskRej(false); setRej(''); l.reload(); } catch (e: any) { toast(e.message); } };
  return <div className="card"><div className="card-b">
    <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
      <Tabs tabs={[['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled']]} value={st} onChange={v => { setSt(v); setSel([]); }} />
      {can('payroll.run') && <button className="btn" onClick={scan}><I.RefreshCw size={14} />Check bookings</button>}
      {sel.length > 0 && can('payroll.approve') && <><span>Pay in</span><input type="month" value={period} onChange={e => setPeriod(e.target.value)} /><button className="btn primary" onClick={() => decide('approved')}>{`Approve ${sel.length}`}</button><button className="btn" onClick={() => setAskRej(true)}>Reject</button></>}
    </div>
    <ErrorBox e={l.error} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th style={{ width: 30 }} /><th>Earned on</th><th>Sales person</th><th>Booking</th><th>Rule</th><th>Amount</th><th>Status</th></tr></thead><tbody>
      {rows.map(r => <tr key={r.id}><td>{r.status === 'pending' && can('payroll.approve') && <input type="checkbox" checked={sel.includes(r.id)} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(x => x !== r.id))} />}</td>
        <td>{fmtDate(r.earned_on)}</td><td><b>{r.employee}</b> <span className="small muted">{r.employee_code}</span></td><td>{`${r.project} · ${r.unit}`}<div className="small muted">{`${r.buyer_name} · ${inr(r.base)}`}</div></td>
        <td>{r.rule}</td><td><b>{inr(r.amount)}</b></td><td><Badge s={r.status} />{r.period && <div className="small muted">{`salary ${r.period}`}</div>}{r.note && <div className="small muted">{r.note}</div>}</td></tr>)}
      {l.data && !rows.length && <tr><td colSpan={7} className="muted">Nothing here. Make a rule, then press “Check bookings”.</td></tr>}
    </tbody></table></div>
    {askRej && <Modal title="Reject incentive" onClose={() => setAskRej(false)} footer={<button className="btn primary" disabled={!rej.trim()} onClick={() => decide('rejected')}>Reject</button>}><label>Why?</label><textarea rows={3} style={{ width: '100%' }} value={rej} onChange={e => setRej(e.target.value)} /></Modal>}
  </div></div>;
}

function Rules() {
  const { can } = useApp(); const toast = useToast(); const l = useLoad<any[]>('/incentives/rules'); const projects = useLoad<any[]>('/m/projects'); const [f, setF] = useState<any>(null);
  const save = async () => { try { const body = { ...f, value: Number(f.value), payment_pct: f.trigger === 'payment' ? Number(f.payment_pct) : undefined, project_id: f.project_id ? Number(f.project_id) : null };
    if (f.id) await put(`/incentives/rules/${f.id}`, body); else await post('/incentives/rules', body); toast('Saved'); setF(null); l.reload(); } catch (e: any) { toast(e.message); } };
  return <div className="card"><div className="card-b">
    {can('payroll.run') && <button className="btn primary mb" onClick={() => setF({ basis: 'percent', trigger: 'booking', is_active: true })}><I.Plus size={14} />New rule</button>}
    <ErrorBox e={l.error} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Rule</th><th>Project</th><th>Incentive</th><th>When earned</th><th>Valid</th><th>Bookings</th><th /></tr></thead><tbody>
      {(l.data ?? []).map(r => <tr key={r.id} style={{ opacity: r.is_active ? 1 : .5 }}><td><b>{r.name}</b></td><td>{r.project ?? 'All projects'}</td><td>{r.basis === 'percent' ? `${r.value}% of sale value` : inr(r.value) + ' per booking'}</td>
        <td>{r.trigger === 'booking' ? 'On booking' : `When ${r.payment_pct}% payment received`}</td><td className="small">{r.valid_from || r.valid_to ? `${r.valid_from ? fmtDate(r.valid_from) : '…'} – ${r.valid_to ? fmtDate(r.valid_to) : '…'}` : 'Always'}</td><td>{r.entries}</td>
        <td>{can('payroll.run') && <button className="btn sm" onClick={() => setF({ ...r, valid_from: r.valid_from?.slice(0, 10), valid_to: r.valid_to?.slice(0, 10) })}><I.Pencil size={13} /></button>}</td></tr>)}
      {l.data && !l.data.length && <tr><td colSpan={7} className="muted">No rules yet. Nothing is assumed – add the incentive rules your company follows.</td></tr>}
    </tbody></table></div>
    {f && <Modal title={f.id ? 'Edit rule' : 'New incentive rule'} onClose={() => setF(null)} footer={<button className="btn primary" onClick={save}>Save</button>}>
      <div className="grid g2">
        <div><label>Name</label><input value={f.name ?? ''} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Villa booking incentive" /></div>
        <div><label>Project</label><select value={f.project_id ?? ''} onChange={e => setF({ ...f, project_id: e.target.value })}><option value="">All projects</option>{(projects.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div><label>Type</label><select value={f.basis} onChange={e => setF({ ...f, basis: e.target.value })}><option value="percent">% of sale value</option><option value="fixed">Fixed amount per booking</option></select></div>
        <div><label>{f.basis === 'percent' ? 'Percent' : 'Amount (₹)'}</label><input type="number" value={f.value ?? ''} onChange={e => setF({ ...f, value: e.target.value })} /></div>
        <div><label>When earned</label><select value={f.trigger} onChange={e => setF({ ...f, trigger: e.target.value })}><option value="booking">On booking</option><option value="payment">When part of the payment is received</option></select></div>
        {f.trigger === 'payment' && <div><label>% of payment received</label><input type="number" min={1} max={100} value={f.payment_pct ?? ''} onChange={e => setF({ ...f, payment_pct: e.target.value })} /></div>}
        <div><label>Valid from</label><input type="date" value={f.valid_from ?? ''} onChange={e => setF({ ...f, valid_from: e.target.value || null })} /></div>
        <div><label>Valid to</label><input type="date" value={f.valid_to ?? ''} onChange={e => setF({ ...f, valid_to: e.target.value || null })} /></div>
      </div>
      <label className="row mt" style={{ gap: 6 }}><input type="checkbox" checked={f.is_active !== false} onChange={e => setF({ ...f, is_active: e.target.checked })} />Active</label>
    </Modal>}
  </div></div>;
}

function Bonus() {
  const { can, me } = useApp(); const toast = useToast(); const l = useLoad<any[]>('/bonus-batches'); const deps = useLoad<any[]>('/m/departments'); const [neu, setNeu] = useState<any>(null); const [open, setOpen] = useState<number | null>(null);
  const create = async () => { try { const r = await post('/bonus-batches', { ...neu, value: Number(neu.value), department_id: neu.department_id ? Number(neu.department_id) : undefined }); toast('Bonus list made – check and send for approval'); setNeu(null); l.reload(); setOpen(r.id); } catch (e: any) { toast(e.message); } };
  return <div className="card"><div className="card-b">
    {can('payroll.run') && <button className="btn primary mb" onClick={() => setNeu({ title: 'Diwali bonus', period: nextPeriod(), basis: 'fixed' })}><I.Gift size={14} />New bonus</button>}
    <ErrorBox e={l.error} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Bonus</th><th>Salary month</th><th>Basis</th><th>People</th><th>Total</th><th>Status</th></tr></thead><tbody>
      {(l.data ?? []).map(b => <tr key={b.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(b.id)}><td><b>{b.title}</b></td><td>{b.period}</td><td>{b.basis === 'fixed' ? inr(b.value) + ' each' : `${b.value}% of salary`}</td><td>{b.people}</td><td><b>{inr(b.total)}</b></td><td><Badge s={b.status} /></td></tr>)}
      {l.data && !l.data.length && <tr><td colSpan={6} className="muted">No bonus yet.</td></tr>}
    </tbody></table></div>
    {neu && <Modal title="New bonus" onClose={() => setNeu(null)} footer={<button className="btn primary" onClick={create}>Make list</button>}>
      <div className="grid g2">
        <div><label>Title</label><input value={neu.title} onChange={e => setNeu({ ...neu, title: e.target.value })} /></div>
        <div><label>Pay in salary month</label><input type="month" value={neu.period} onChange={e => setNeu({ ...neu, period: e.target.value })} /></div>
        <div><label>Basis</label><select value={neu.basis} onChange={e => setNeu({ ...neu, basis: e.target.value })}><option value="fixed">Same amount for each</option><option value="percent">% of monthly salary</option></select></div>
        <div><label>{neu.basis === 'fixed' ? 'Amount (₹)' : 'Percent'}</label><input type="number" value={neu.value ?? ''} onChange={e => setNeu({ ...neu, value: e.target.value })} /></div>
        <div><label>Department</label><select value={neu.department_id ?? ''} onChange={e => setNeu({ ...neu, department_id: e.target.value })}><option value="">All active employees</option>{(deps.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
      </div>
      <div className="small muted mt">You can change each person’s amount before sending it for approval. Founder / Director approves; the maker cannot approve.</div>
    </Modal>}
    {open && <BonusDetail id={open} myId={me?.user_id} onClose={() => setOpen(null)} onChanged={l.reload} />}
  </div></div>;
}

function BonusDetail({ id, myId, onClose, onChanged }: { id: number; myId?: number; onClose: () => void; onChanged: () => void }) {
  const { can } = useApp(); const toast = useToast(); const l = useLoad<any>(`/bonus-batches/${id}`, [id]); const b = l.data; const [note, setNote] = useState('');
  const act = async (fn: () => Promise<any>, msg: string) => { try { await fn(); toast(msg); l.reload(); onChanged(); } catch (e: any) { toast(e.message); } };
  const draft = b && ['draft', 'rejected'].includes(b.status);
  return <Modal size="lg" title={b ? `${b.title} · ${b.period}` : 'Bonus'} onClose={onClose} footer={b && <>
    {draft && can('payroll.run') && <button className="btn primary" onClick={() => act(() => post(`/bonus-batches/${id}/submit`), 'Sent for approval')}><I.Send size={14} />Send for approval</button>}
    {b.status === 'submitted' && can('payroll.approve') && b.created_by !== myId && <><input placeholder="Note (needed to reject)" value={note} onChange={e => setNote(e.target.value)} />
      <button className="btn" onClick={() => act(() => post(`/bonus-batches/${id}/decide`, { decision: 'rejected', note }), 'Rejected')}>Reject</button>
      <button className="btn primary" onClick={() => act(() => post(`/bonus-batches/${id}/decide`, { decision: 'approved', note: note || undefined }), 'Approved – added to salary')}>Approve</button></>}</>}>
    <ErrorBox e={l.error} />
    {b && <><div className="row mb" style={{ gap: 8 }}><Badge s={b.status} /><span className="muted">{`${b.lines.length} people · total ${inr(b.lines.reduce((a: number, x: any) => a + x.amount, 0))}`}</span></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th><th>Department</th><th>Amount</th></tr></thead><tbody>
        {b.lines.map((x: any) => <tr key={x.id}><td><b>{x.name}</b> <span className="small muted">{x.employee_code}</span></td><td>{x.department ?? '—'}</td>
          <td>{draft && can('payroll.run') ? <input type="number" defaultValue={x.amount} style={{ width: 110 }} onBlur={e => { if (Number(e.target.value) !== x.amount) act(() => put(`/bonus-lines/${x.id}`, { amount: Number(e.target.value) }), 'Saved'); }} /> : inr(x.amount)}</td></tr>)}
      </tbody></table></div></>}
  </Modal>;
}

// ---------------------------------------------------------------- #10 / #22 payroll run tools
export function PayrollToolsPage() {
  const runs = useLoad<any[]>('/payroll/runs'); const [run, setRun] = useState<number | null>(null); const [tab, setTab] = useState('wa');
  const sel = run ?? runs.data?.find(r => r.status === 'locked')?.id ?? runs.data?.[0]?.id ?? null;
  return <>
    <PageHead title="Payslip sharing & statutory reports" sub="Send each person a WhatsApp message that the payslip is ready (no salary amount in the message), and download PF, ESI, PT and TDS reports." />
    <ErrorBox e={runs.error} />
    <div className="row mb" style={{ gap: 8 }}><span>Payroll month</span><select value={sel ?? ''} onChange={e => setRun(Number(e.target.value))}>{(runs.data ?? []).map(r => <option key={r.id} value={r.id}>{`${r.period} · ${r.status}`}</option>)}</select></div>
    <Tabs tabs={[['wa', 'WhatsApp payslips'], ['pf', 'PF (ECR)'], ['esi', 'ESI'], ['pt', 'Professional tax'], ['tds', 'TDS']]} value={tab} onChange={setTab} />
    <div className="mt">{sel ? (tab === 'wa' ? <WaShare run={sel} /> : <Statutory run={sel} kind={tab} />) : <div className="muted">No payroll yet.</div>}</div>
  </>;
}

function WaShare({ run }: { run: number }) {
  const toast = useToast(); const l = useLoad<any>(`/payroll/runs/${run}/whatsapp`, [run]); const d = l.data;
  const link = typeof window !== 'undefined' ? `${location.origin}/m/?tab=payslips` : '';
  const msg = (r: any) => `Namaste ${r.first_name}, your salary slip for ${d.run.period} is ready. Open the SDI HRMS app → Money → Salary slips, or ${link}\n– HR, Shree Deshik Infra`;
  const phone = (p: string) => String(p ?? '').replace(/\D/g, '').slice(-10);
  const send = async (r: any) => { window.open(`https://wa.me/91${phone(r.phone)}?text=${encodeURIComponent(msg(r))}`, '_blank'); try { await post(`/payroll/items/${r.item_id}/whatsapp-sent`, {}); l.reload(); } catch (e: any) { toast(e.message); } };
  return <div className="card"><div className="card-b"><ErrorBox e={l.error} />
    {d && <><div className="row mb" style={{ gap: 8 }}><Badge c="b-green">{`Sent ${d.sent}`}</Badge><Badge c="b-yellow">{`Not sent ${d.rows.length - d.sent}`}</Badge><span className="small muted">The message only says the slip is ready; the person opens it after login.</span></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th><th>Mobile</th><th>Status</th><th /></tr></thead><tbody>
        {d.rows.map((r: any) => <tr key={r.item_id}><td><b>{r.name}</b> <span className="small muted">{r.employee_code}</span></td><td>{r.phone ?? <span className="muted">no mobile</span>}</td>
          <td>{r.wa_sent_at ? <><Badge c="b-green">Sent</Badge><div className="small muted">{`${fmtDT(r.wa_sent_at)} · ${r.sent_by ?? ''}`}</div></> : <Badge c="b-yellow">Not sent</Badge>}</td>
          <td style={{ whiteSpace: 'nowrap' }}>{phone(r.phone).length === 10 && <button className="btn sm" style={{ background: '#25D366', color: '#fff', borderColor: '#25D366' }} onClick={() => send(r)}><WaIcon size={13} />{r.wa_sent_at ? 'Send again' : 'Send'}</button>}
            {r.wa_sent_at && <button className="btn sm" onClick={async () => { await post(`/payroll/items/${r.item_id}/whatsapp-sent`, { undo: true }); l.reload(); }}>Mark not sent</button>}</td></tr>)}
      </tbody></table></div></>}
  </div></div>;
}

function Statutory({ run, kind }: { run: number; kind: string }) {
  const l = useLoad<any>(`/payroll/runs/${run}/statutory?kind=${kind}`, [run, kind]); const d = l.data;
  return <div className="card"><div className="card-b"><ErrorBox e={l.error} />
    {d && <><div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
      <button className="btn" onClick={() => download(`/payroll/runs/${run}/statutory?kind=${kind}&format=xlsx`, `${kind.toUpperCase()}-${d.run.period}.xlsx`)}><I.Download size={14} />Excel</button>
      {kind === 'pf' && <button className="btn" onClick={() => download(`/payroll/runs/${run}/statutory?kind=pf&format=ecr`, `ECR-${d.run.period}.txt`)}><I.FileText size={14} />ECR text file</button>}
      {d.run.status !== 'locked' && <Badge c="b-orange">Payroll not locked yet – figures may change</Badge>}</div>
      <div className={d.missing ? 'warn mb' : 'note mb'}>{d.note}</div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr>{d.cols.map(([k, t]: any) => <th key={k}>{t}</th>)}</tr></thead><tbody>
        {d.rows.map((r: any, i: number) => <tr key={i}>{d.cols.map(([k]: any) => <td key={k}>{typeof r[k] === 'number' && !['days', 'ncp'].includes(k) ? inr(r[k]) : (r[k] || (['uan', 'esic_ip'].includes(k) ? <Badge c="b-red">missing</Badge> : '—'))}</td>)}</tr>)}
        {!d.rows.length && <tr><td colSpan={d.cols.length} className="muted">No deductions of this type in this payroll.</td></tr>}
      </tbody></table></div></>}
  </div></div>;
}

// ---------------------------------------------------------------- #20 F&F statement (used inside HR → Exits)
export function FnfPanel({ exitId }: { exitId: number }) {
  const toast = useToast(); const l = useLoad<any>(`/exits/${exitId}/fnf`, [exitId]); const [lines, setLines] = useState<any[] | null>(null); const d = l.data;
  const cur = lines ?? d?.lines ?? []; const net = cur.reduce((a: number, x: any) => a + (x.kind === 'earning' ? 1 : -1) * Number(x.amount || 0), 0);
  const set = (i: number, k: string, v: any) => setLines(cur.map((x: any, j: number) => j === i ? { ...x, [k]: v } : x));
  return <div className="card mt"><div className="card-h"><b>Full & final statement</b>{d && <span className="small muted">{d.final ? ' · saved figures' : ' · draft estimate – check and save'}</span>}</div><div className="card-b">
    <ErrorBox e={l.error} />
    {d && <><table className="tbl"><tbody>
      {cur.map((x: any, i: number) => <tr key={i}><td><select value={x.kind} onChange={e => set(i, 'kind', e.target.value)}><option value="earning">Earning</option><option value="deduction">Deduction</option></select></td>
        <td><input style={{ width: '100%' }} value={x.label} onChange={e => set(i, 'label', e.target.value)} /></td><td><input type="number" style={{ width: 120 }} value={x.amount} onChange={e => set(i, 'amount', e.target.value)} /></td>
        <td><button className="btn sm" onClick={() => setLines(cur.filter((_: any, j: number) => j !== i))}><I.Trash2 size={13} /></button></td></tr>)}
      <tr><td colSpan={2}><b>{net >= 0 ? 'Net payable to employee' : 'Net recoverable'}</b></td><td><b>{inr(Math.abs(net))}</b></td><td /></tr>
    </tbody></table>
      {d.gratuity && <div className="small muted mt">{`Gratuity: ${d.gratuity.years} years of service, basic ${inr(d.gratuity.basic)} (${d.gratuity.basic_percent}%). ${d.gratuity.eligible ? '' : 'Less than 5 years – not due unless your policy says otherwise.'} Check with the CA.`}</div>}
      <div className="row mt" style={{ gap: 8 }}>
        <button className="btn" onClick={() => setLines([...cur, { kind: 'earning', label: '', amount: 0 }])}><I.Plus size={14} />Add line</button>
        <button className="btn primary" onClick={async () => { try { await put(`/exits/${exitId}/fnf`, { lines: cur.map((x: any) => ({ ...x, amount: Number(x.amount) })) }); toast('Saved'); setLines(null); l.reload(); } catch (e: any) { toast(e.message); } }}><I.Save size={14} />Save figures</button>
        <button className="btn" onClick={() => download(`/exits/${exitId}/fnf.pdf`, `FnF-${d.exit.employee_code}.pdf`)}><I.Download size={14} />PDF</button>
      </div></>}
  </div></div>;
}
