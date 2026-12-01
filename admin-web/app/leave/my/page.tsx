'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { Badge, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { ApplyLeave, BalanceCards, CompOffClaim, ENTRY_LABEL, LeaveNewsWatcher, LeaveSentPopup, RequestRow } from '@/components/Leave';
import { get, post, fmtDate, fmtDT, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

/** Employee Leave Dashboard (policy §14) — also used on the Windows desktop app. */
function MyLeave() {
  const { me } = useApp(); const toast = useToast();
  const d = useLoad<any>(me?.employee ? '/me/leave/dashboard' : null, [me?.employee?.id]);
  const list = useLoad<any[]>(me?.employee ? '/me/leave' : null); const co = useLoad<any[]>(me?.employee ? '/me/comp-off' : null);
  const [tab, setTab] = useState('requests'); const [year, setYear] = useState(Number(today().slice(0, 4)));
  const ledger = useLoad<any[]>(tab === 'ledger' ? `/me/leave/ledger?year=${year}` : null, [tab, year]);
  const [apply, setApply] = useState(false); const [sent, setSent] = useState<any>(null); const [claim, setClaim] = useState(false); const [trail, setTrail] = useState<any>(null);
  const reload = () => { d.reload(); list.reload(); co.reload(); };
  if (!me?.employee) return <div className="card empty">This login is not linked to an employee profile.</div>;
  const x = d.data;
  return <>
    <PageHead title="My Leave" sub="Balances, requests and attendance – CL & SL are credited on 1 January and lapse on 31 December; EL is earned at 1 day per 20 days worked">
      <button className="btn" onClick={() => setClaim(true)}><I.CalendarPlus size={15} />Claim comp-off</button>
      <button className="btn primary" onClick={() => setApply(true)}><I.Plus size={15} />Apply leave / WFH</button>
    </PageHead>
    {x && <>
      <BalanceCards balances={x.balances} />
      <div className="grid g4 mt">
        <Stat icon={<I.Hourglass size={20} />} label="Pending requests" value={x.counts.pending} color="var(--c-warning)" onClick={() => setTab('requests')} />
        <Stat icon={<I.CheckCircle2 size={20} />} label={`Approved in ${x.year}`} value={x.counts.approved} sub={`${x.counts.days_availed} day(s) of leave availed`} color="var(--c-success)" />
        <Stat icon={<I.XCircle size={20} />} label="Rejected" value={x.counts.rejected} color="var(--c-danger)" />
        <Stat icon={<I.Wallet size={20} />} label="Leave without pay" value={`${x.lwp_days} d`} sub="Salary deducted as per payroll rules" color="var(--c-secondary)" />
      </div>
      {x.unauthorized_open > 0 && <div className="warn mt"><b>{x.unauthorized_open} day(s) marked as unauthorized absence.</b> Apply leave for those dates or give your explanation to HR.</div>}
      <div className="grid g2 mt">
        <div className="card"><div className="card-h"><h3>This month’s attendance</h3><span className="small muted right">{x.month?.period}</span></div><div className="card-b">
          {x.month ? <div className="grid g4">{[['Present', x.month.present, 'var(--c-success)'], ['Half day', x.month.half_day, 'var(--c-warning)'], ['On leave', x.month.on_leave, 'var(--c-primary)'], ['Absent', x.month.absent, 'var(--c-danger)'], ['Paid leave', x.month.paid_leave], ['Unpaid', x.month.unpaid_leave], ['Holidays', x.month.holiday], ['Weekly off', x.month.weekly_off]].map(([l, v, c]: any) => <div key={l}><div style={{ fontSize: 22, fontWeight: 700, color: c }}>{v}</div><div className="small muted">{l}</div></div>)}</div> : <div className="muted small">Attendance policy not configured yet.</div>}
        </div></div>
        <div className="card"><div className="card-h"><h3>Upcoming holidays</h3></div><div className="card-b">{x.upcoming_holidays.length ? x.upcoming_holidays.map((h: any) => <div key={h.holiday_date} className="kv"><span>{h.name}</span><span className="small">{fmtDate(h.holiday_date)} <Badge c={h.holiday_type === 'national' ? 'b-navy' : 'b-orange'}>{h.holiday_type}</Badge></span></div>) : <span className="muted small">None published</span>}</div></div>
      </div>
    </>}
    <div className="mt"><Tabs tabs={[['requests', 'My requests'], ['comp_off', 'Comp-off'], ['ledger', 'Balance history']]} value={tab} onChange={setTab} /></div>
    {tab === 'requests' && <div className="card card-b">{(list.data ?? []).map(l => <RequestRow key={l.id} l={l} onClick={async () => setTrail({ l, t: await get(`/me/leave/${l.id}/trail`) })} />)}{!list.data?.length && <div className="muted small">No requests yet</div>}</div>}
    {tab === 'comp_off' && <div className="card card-b">{(co.data ?? []).map(c => <div key={c.id} className="kv"><span><b>{fmtDate(c.work_date)}</b> · {c.day_kind.replace('_', ' ')} · {c.days} day<div className="small muted">{c.reason}{c.expires_on ? ` · valid till ${fmtDate(c.expires_on)}` : ''}{c.double_wages_amount ? ` · double wages ₹${c.double_wages_amount}` : ''}</div></span><span><Badge s={c.status} />{c.status === 'approved' && <div className="small muted">{c.remaining} left</div>}</span></div>)}{!co.data?.length && <div className="muted small">No comp-off yet</div>}</div>}
    {tab === 'ledger' && <div className="card"><div className="card-h"><h3>Every credit and deduction</h3><select className="right" value={year} onChange={e => setYear(Number(e.target.value))}>{[0, 1, 2].map(i => Number(today().slice(0, 4)) - i).map(y => <option key={y}>{y}</option>)}</select></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Leave</th><th>Date</th><th>Entry</th><th className="num">Days</th><th className="num">Balance</th><th>Details</th></tr></thead>
        <tbody>{(ledger.data ?? []).map(r => <tr key={r.id}><td><b>{r.code}</b></td><td>{fmtDT(r.created_at)}</td><td>{ENTRY_LABEL[r.entry_type] ?? r.entry_type}</td><td className="num" style={{ color: r.days < 0 ? 'var(--c-danger)' : 'var(--c-success)' }}>{r.days > 0 ? '+' : ''}{r.days}</td><td className="num"><b>{r.running_balance}</b></td><td className="small muted">{r.note}</td></tr>)}</tbody></table></div></div>}
    {apply && <ApplyLeave balances={x?.balances} onClose={() => setApply(false)} onDone={r => { setApply(false); setSent(r); reload(); }} />}
    {sent && <LeaveSentPopup r={sent} onClose={() => setSent(null)} />}
    {claim && <CompOffClaim onClose={() => setClaim(false)} onDone={() => { setClaim(false); reload(); }} />}
    {trail && <Modal title={`${trail.l.request_no} – approval status`} onClose={() => setTrail(null)}>
      <p className="small muted">{trail.l.reason}</p>
      {trail.t.map((s: any) => <div key={s.id} className="kv"><span><b>Level {s.step_index + 1}: {s.approver_kind.replace(/_/g, ' ')}</b><div className="small muted">{s.approver_email}{s.comment && ` — “${s.comment}”`}</div></span><span><Badge s={s.status} /><div className="small muted">{fmtDT(s.decided_at)}</div></span></div>)}
      {trail.l.decision_comment && <div className="note mt">{trail.l.decision_comment}</div>}
      {['pending', 'approved'].includes(trail.l.status) && (trail.l.status === 'pending' || trail.l.from_date > today()) && <button className="btn danger mt" onClick={async () => { await post(`/me/leave/${trail.l.id}/cancel`, { reason: 'Cancelled by employee' }); toast('Cancelled – days returned to your balance'); setTrail(null); reload(); }}><I.Undo2 size={14} />Cancel request</button>}
    </Modal>}
  </>;
}
export default function Page() { return <AdminPage><MyLeave /></AdminPage>; }
