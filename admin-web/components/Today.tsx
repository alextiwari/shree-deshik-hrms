'use client';
// "Today – my work": everything a person must do today on one page, from the rights they have,
// with one-tap actions (call, WhatsApp reminder, verify, deposit) so nobody has to hunt through the menu.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import * as I from 'lucide-react';
import { useApp } from '@/lib/ctx';
import { api, fmtDate, fmtDT, get, inr } from '@/lib/api';
import { ErrorBox, useLoad, useToast } from './ui';
import { CallBtns } from './CallBtns';
import { BookingModal, LeadModal } from './Crm';
import { FestiveBanner } from './Festivals';

const ICON: Record<string, any> = { tasks: I.ListTodo, followups: I.PhoneCall, visits: I.MapPin, dues: I.IndianRupee, verify: I.ShieldCheck, deposit: I.Landmark, waiting: I.Hourglass, bounced: I.CircleX, on_leave: I.Plane, missed: I.AlarmClockOff, papers: I.FileWarning };
const TONE: Record<string, string> = { followups: 'blue', visits: 'violet', dues: 'orange', verify: 'green', deposit: 'green', waiting: 'amber', bounced: 'red', tasks: 'navy', on_leave: 'grey', missed: 'amber', papers: 'red' };
const EMPTY: Record<string, string> = { tasks: 'No task due today.', followups: 'No follow-up call due. Good work!', dues: 'No instalment due in the next 3 days.', verify: 'Every receipt is verified.' };
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const hello = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

export function TodayWork() {
  const { me, branding, can } = useApp(); const T = useLoad<any>('/me/today'); const toast = useToast();
  const [appr, setAppr] = useState(0); const [lead, setLead] = useState<number | null>(null); const [bk, setBk] = useState<number | null>(null); const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { get('/approvals/inbox').then(x => setAppr(x.length)).catch(() => {}); }, []);
  const d = T.data; const name = me?.employee?.first_name ?? (me as any)?.display_name ?? '';
  const co = branding?.company_name ?? 'Shree Deshik Infra';
  const act = async (key: string, url: string, body: any, msg: string) => { setBusy(key); try { await api(url, { method: 'POST', body }); toast(msg); T.reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(null); } };
  const today = new Date().toISOString().slice(0, 10);
  const total = (d?.sections ?? []).reduce((a: number, s: any) => a + (['on_leave'].includes(s.key) ? 0 : s.count), 0) + appr;

  const row = (s: any, x: any, i: number) => {
    switch (s.key) {
      case 'tasks': return <Link key={x.id} href="/tasks/" className="tw-row"><b>{x.title}</b><span className="muted">{x.project ?? ''}</span><span className={`tw-tag ${x.priority === 'urgent' || x.priority === 'high' ? 'red' : ''}`}>{x.due_date ? (String(x.due_date).slice(0, 10) < today ? 'Late · ' : '') + fmtDate(x.due_date) : 'No date'}</span></Link>;
      case 'followups': return <div key={x.id} className="tw-row" onClick={() => setLead(x.id)}><b>{x.name}</b><span className="muted">{x.project ?? ''}</span><span className={`tw-tag ${x.late ? 'red' : ''}`}>{x.late ? 'Late · ' : ''}{fmtDT(x.next_followup_at)}</span><CallBtns phone={x.phone} text={`Namaste ${x.name}, ${co} se baat kar rahe hain.`} /></div>;
      case 'visits': return <div key={x.id} className="tw-row" onClick={() => setLead(x.lead_id)}><b>{x.name}</b><span className="muted">{x.project ?? ''}</span><span className="tw-tag">{fmtDT(x.visit_at)}</span><CallBtns phone={x.phone} text={`Namaste ${x.name}, aaj ki site visit ke liye ${co} aapka intezaar kar raha hai.`} /></div>;
      case 'dues': return <div key={x.id} className="tw-row" onClick={() => setBk(x.id)}><b>{x.buyer_name}</b><span className="muted">{x.project} · {x.unit} · {x.stage}</span><span className={`tw-tag ${x.late_days ? 'red' : 'amber'}`}>{x.late_days ? `${x.late_days} days late` : `Due ${fmtDate(x.due_date)}`}</span><b className="tw-amt">{inr(x.balance)}</b>
        <CallBtns phone={x.phone} text={`Namaste ${x.buyer_name}, aapke unit ${x.unit} (${x.project}) ki kisht "${x.stage}" ke ₹${Math.round(x.balance).toLocaleString('en-IN')} ${x.late_days ? 'baki hain' : `${fmtDate(x.due_date)} ko due hain`}. Kripya jama karke UTR bhejiye. – ${co}`} /></div>;
      case 'verify': return <div key={x.id} className="tw-row" onClick={() => setBk(x.booking_id)}><b>{x.buyer_name}</b><span className="muted">{x.receipt_no} · {x.mode} · {fmtDate(x.paid_on)}</span><b className="tw-amt">{inr(x.amount)}</b>
        <button className="btn sm primary" disabled={busy === 'v' + x.id} onClick={e => { e.stopPropagation(); act('v' + x.id, `/crm/receipts/${x.id}/verify`, {}, 'Verified'); }}><I.Check size={13} />Seen in bank</button></div>;
      case 'deposit': return <div key={x.id} className="tw-row" onClick={() => setBk(x.booking_id)}><b>{x.buyer_name}</b><span className="muted">{String(x.kind).toUpperCase()} {x.instrument_no ?? ''} · {x.instrument_date ? fmtDate(x.instrument_date) : ''}</span><b className="tw-amt">{inr(x.amount)}</b>
        <button className="btn sm" disabled={busy === 'd' + x.id} onClick={e => { e.stopPropagation(); act('d' + x.id, `/crm/cheques/${x.id}/deposit`, { deposited_on: today }, 'Marked as deposited'); }}><I.Landmark size={13} />Deposited</button></div>;
      case 'waiting': return <div key={x.id} className="tw-row" onClick={() => setBk(x.booking_id)}><b>{x.buyer_name}</b><span className="muted">Cheque {x.instrument_no} · deposited {fmtDate(x.deposited_on)}</span><b className="tw-amt">{inr(x.amount)}</b>
        <button className="btn sm primary" disabled={busy === 'c' + x.id} onClick={e => { e.stopPropagation(); act('c' + x.id, `/crm/cheques/${x.id}/clear`, { cleared_on: today }, 'Cleared – receipt made'); }}><I.CircleCheck size={13} />Cleared</button></div>;
      case 'bounced': return <div key={x.id} className="tw-row" onClick={() => setBk(x.booking_id)}><b>{x.buyer_name}</b><span className="muted">{x.instrument_no ? `Cheque ${x.instrument_no} · ` : ''}{x.reason ?? ''}</span><b className="tw-amt">{inr(x.amount)}</b>
        <CallBtns phone={x.phone} text={`Namaste ${x.buyer_name}, aapka ₹${Math.round(x.amount).toLocaleString('en-IN')} ka payment${x.instrument_no ? ` (cheque ${x.instrument_no})` : ''} bank se wapas aa gaya hai. Kripya dobara payment kar dijiye. – ${co}`} /></div>;
      case 'on_leave': return <div key={x.id + '-' + i} className="tw-row"><b>{x.name}</b><span className="muted">{String(x.request_kind).replace(/_/g, ' ')}</span><span className="tw-tag">till {fmtDate(x.to_date)}</span></div>;
      case 'missed': return <Link key={x.id} href="/attendance/missed/" className="tw-row"><b>{x.name}</b><span className="tw-tag amber">{fmtDate(x.work_date)}</span></Link>;
      case 'papers': return <div key={x.id} className="tw-row"><b>{x.name}</b><span className="muted">{x.doc_type}</span><span className={`tw-tag ${String(x.expiry_date).slice(0, 10) < today ? 'red' : 'amber'}`}>{fmtDate(x.expiry_date)}</span></div>;
      default: return null;
    }
  };

  return <>
    <div className="tw-hero">
      <div><small>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</small><h1>{hello()}{name ? `, ${name}` : ''}</h1>
        <p>{T.loading ? 'Checking your work…' : total ? <>You have <b>{total}</b> things to do today. Start from the top.</> : 'Nothing pending right now. 🎉'}</p></div>
      <div className="row" style={{ gap: 6, marginLeft: 'auto', flexWrap: 'wrap' }}>
        {can('reports.read', 'crm.receipts', 'crm.leads.all') && <button className="btn" onClick={async () => { try { const r = await get('/reports/daily-text'); window.open(r.whatsapp, '_blank'); } catch (e: any) { toast(e.message, true); } }}><I.Send size={14} />Daily report → WhatsApp</button>}
        <button className="btn" onClick={() => T.reload()}><I.RefreshCw size={14} />Refresh</button></div>
    </div>
    <FestiveBanner />
    <ErrorBox e={T.error} />
    {d && <div className="tw-chips">
      {appr > 0 && <Link href="/approvals/" className="tw-chip red"><I.Inbox size={16} /><b>{appr}</b> approvals waiting for you</Link>}
      {d.leave_pending > 0 && <Link href="/leave/" className="tw-chip amber"><I.Plane size={16} /><b>{d.leave_pending}</b> leave requests</Link>}
      {d.team_followups_late > 0 && <Link href="/crm/leads/?tab=pending" className="tw-chip amber"><I.PhoneMissed size={16} /><b>{d.team_followups_late}</b> team follow-ups late</Link>}
      {d.leads_unassigned > 0 && <Link href="/crm/leads/" className="tw-chip blue"><I.UserPlus size={16} /><b>{d.leads_unassigned}</b> leads not given to anyone</Link>}
      {d.team_tasks_late > 0 && <Link href="/tasks/" className="tw-chip amber"><I.ListTodo size={16} /><b>{d.team_tasks_late}</b> team tasks late</Link>}
    </div>}
    <div className="tw-grid">{(d?.sections ?? []).map((s: any) => { const Ic = ICON[s.key] ?? I.Circle;
      return <div key={s.key} className={`card tw-card t-${TONE[s.key] ?? 'navy'}`}>
        <div className="tw-head"><span className="tw-ic"><Ic size={17} /></span><h3>{s.title}</h3><span className="tw-count">{s.count}</span>{s.total > 0 && <span className="tw-total">{cr(s.total)}</span>}{s.link && <Link className="right small" href={s.link}>Open all <I.ChevronRight size={12} /></Link>}</div>
        {s.late > 0 && <div className="tw-late"><I.TriangleAlert size={13} />{s.late} are late – call these first</div>}
        <div className="tw-list">{s.items.length ? s.items.map((x: any, i: number) => row(s, x, i)) : <div className="tw-empty"><I.CircleCheck size={15} />{EMPTY[s.key] ?? 'Nothing here.'}</div>}</div>
        {s.count > s.items.length && <Link className="tw-more" href={s.link ?? '#'}>+ {s.count - s.items.length} more</Link>}
      </div>; })}</div>
    {lead && <LeadModal id={lead} onClose={() => setLead(null)} onChanged={T.reload} />}
    {bk && <BookingModal id={bk} onClose={() => setBk(null)} onChanged={T.reload} />}
  </>;
}
