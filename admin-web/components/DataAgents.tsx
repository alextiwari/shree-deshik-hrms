'use client';
// Department agents: each one looks for empty details and asks for them one by one (API: backend/src/modules/data-agents.ts).
// AgentAsk = the small pop-up on every page (Shell). AgentsPage = Administration → Department agents.
import { FormEvent, useCallback, useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, PageHead, useLoad, useToast } from '@/components/ui';
import { fmtDate, get, post, put } from '@/lib/api';
import { getLang } from '@/lib/i18n';

type Q = { id: number; agent: string; agent_label: string; agent_label_hi: string; who: string; label: string; label_hi: string; kind: string; options: string[] | null; answer?: string; answered_at?: string };
const hi = () => getLang() === 'hi';
const ICON: Record<string, any> = { hr: I.Users, projects: I.Building2, sales: I.BadgeCheck, postsales: I.HandCoins, accounts: I.Calculator, society: I.Landmark };
const LATER = 'sdi.agentLater';

function AnswerField({ q, value, onChange, id }: { q: Q; value: string; onChange: (v: string) => void; id: string }) {
  if (q.kind === 'select') return <select id={id} value={value} onChange={e => onChange(e.target.value)}><option value="">Choose…</option>{q.options!.map(o => <option key={o}>{o}</option>)}</select>;
  return <input id={id} value={value} onChange={e => onChange(e.target.value)} autoComplete="off" type={q.kind === 'date' ? 'date' : q.kind === 'email' ? 'email' : 'text'}
    inputMode={q.kind === 'phone' ? 'tel' : q.kind === 'number' ? 'decimal' : undefined} maxLength={300} />;
}

/** One question at a time. "Later" hides it until the next visit (this browser tab), "Skip" asks again after 7 days. */
export function AgentAsk() {
  const [d, setD] = useState<{ left: number; question: Q | null } | null>(null); const [v, setV] = useState(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const [hide, setHide] = useState(true);
  const load = useCallback(() => get('/agents/next').then(x => { setD(x); setV(''); setErr(null); }).catch(() => setD(null)), []);
  useEffect(() => { let off = false; try { off = sessionStorage.getItem(LATER) === '1'; } catch {} if (off) return; setHide(false); const t = setTimeout(load, 2500); return () => clearTimeout(t); }, [load]);
  const later = () => { setHide(true); try { sessionStorage.setItem(LATER, '1'); } catch {} };
  const q = d?.question; if (hide || !q) return null;
  const run = async (f: () => Promise<any>) => { setBusy(true); setErr(null); try { await f(); await load(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const save = (e: FormEvent) => { e.preventDefault(); if (v.trim()) run(() => post(`/agents/questions/${q.id}/answer`, { value: v })); };
  const Ic = ICON[q.agent] ?? I.Bot;
  return <form className="agent-ask" onSubmit={save} aria-label="Department agent question">
    <div className="agent-ask-h"><span className="agent-ic"><Ic size={16} /></span><b>{hi() ? q.agent_label_hi : q.agent_label}</b><a className="small" href={`/agents/?agent=${q.agent}`}>{d!.left} left</a>
      <button type="button" className="iconbtn" onClick={later} aria-label="Later" title="Later"><I.X size={15} /></button></div>
    <div className="small muted">{q.who}</div>
    <label htmlFor="agent-v">{hi() ? q.label_hi : q.label}</label>
    <AnswerField q={q} value={v} onChange={setV} id="agent-v" />
    <ErrorBox e={err} />
    <div className="row" style={{ gap: 8 }}><button className="btn sm primary" disabled={busy || !v.trim()}><I.Check size={14} />Save</button>
      <button type="button" className="btn sm" disabled={busy} onClick={() => run(() => post(`/agents/questions/${q.id}/skip`))}>Skip</button><button type="button" className="btn sm ghost" onClick={later}>Later</button></div>
  </form>;
}

function Row({ q, onDone }: { q: Q; onDone: () => void }) {
  const [v, setV] = useState(''); const [busy, setBusy] = useState(false); const toast = useToast();
  const run = async (f: () => Promise<any>) => { setBusy(true); try { const r = await f(); if (r?.message) toast(r.message); onDone(); } catch (e: any) { toast(e.message, true); setBusy(false); } };
  return <tr><td><b>{q.who}</b></td><td><label htmlFor={`aq-${q.id}`}>{hi() ? q.label_hi : q.label}</label></td>
    <td><form className="row agent-row" onSubmit={e => { e.preventDefault(); if (v.trim()) run(() => post(`/agents/questions/${q.id}/answer`, { value: v })); }}><AnswerField q={q} value={v} onChange={setV} id={`aq-${q.id}`} />
      <button className="btn sm primary" disabled={busy || !v.trim()}>Save</button><button type="button" className="btn sm" disabled={busy} onClick={() => run(() => post(`/agents/questions/${q.id}/skip`))}>Skip</button></form></td></tr>;
}

export function AgentsPage() {
  const S = useLoad<any>('/agents/summary'); const [agent, setAgent] = useState(''); const [tab, setTab] = useState('open'); const [busy, setBusy] = useState(false); const toast = useToast();
  useEffect(() => { const a = new URLSearchParams(location.search).get('agent'); if (a) setAgent(a); }, []);
  const agents: any[] = S.data?.agents ?? []; const cur = agents.find(a => a.key === agent) ?? agents[0];
  const L = useLoad<Q[]>(cur && tab !== 'who' ? `/agents/questions?agent=${cur.key}&status=${tab}` : null, [cur?.key, tab]);
  const reload = () => { S.reload(); L.reload(); };
  const scan = async () => { setBusy(true); try { const r = await post('/agents/scan'); toast(`Checked: ${r.added} new, ${r.filled} already filled`); reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); } };
  return <>
    <PageHead title="Department agents" sub="Each agent checks its department every day and asks for the details that are empty. Your answer goes straight into the right record."><button className="btn" onClick={scan} disabled={busy}><I.RefreshCw size={15} />Check now</button></PageHead>
    <ErrorBox e={S.error} />
    {S.data && !agents.length && <div className="card card-b">No agent has questions for you. Admin can change who is asked.</div>}
    <div className="agent-cards">{agents.map(a => { const Ic = ICON[a.key] ?? I.Bot; return <button key={a.key} className={`card agent-card${cur?.key === a.key ? ' on' : ''}`} aria-pressed={cur?.key === a.key} onClick={() => setAgent(a.key)}>
      <span className="agent-ic"><Ic size={18} /></span><span><b>{hi() ? a.hi : a.label}</b><span className="small muted">{a.open ? `${a.open} details missing` : 'All filled'}{a.today ? ` · ${a.today} filled today` : ''}</span></span></button>; })}</div>
    {cur && <div className="card"><div className="tabs" style={{ padding: '0 14px' }}>{[['open', `To answer (${cur.open})`], ['later', `Skipped (${cur.later})`], ['answered', `Answered (${cur.answered})`], ...(S.data.can_manage ? [['who', 'Who is asked']] : [])].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'who' ? <Who agent={cur} onSaved={S.reload} /> : <><ErrorBox e={L.error} /><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Record</th><th>Missing detail</th><th>{tab === 'answered' ? 'Answer' : 'Your answer'}</th></tr></thead>
        <tbody>{(L.data ?? []).map(q => tab === 'answered' ? <tr key={q.id}><td><b>{q.who}</b></td><td>{hi() ? q.label_hi : q.label}</td><td>{q.answer} <span className="small muted">{fmtDate(q.answered_at)}</span></td></tr> : <Row key={q.id} q={q} onDone={reload} />)}
          {L.data && !L.data.length && <tr><td colSpan={3} className="empty">{tab === 'open' ? 'Nothing is missing here.' : 'Nothing here yet.'}</td></tr>}</tbody></table></div>
        {tab === 'open' && cur.open > 300 && <p className="small muted" style={{ padding: '0 16px 12px' }}>Showing the first 300.</p>}</>}
    </div>}
  </>;
}

function Who({ agent, onSaved }: { agent: any; onSaved: () => void }) {
  const D = useLoad<any>('/agents/settings'); const [r, setR] = useState<string[] | null>(null); const [on, setOn] = useState(true); const toast = useToast();
  useEffect(() => { if (D.data) { setR(D.data.roles[agent.key]); setOn(!D.data.off.includes(agent.key)); } }, [D.data, agent.key]);
  if (D.error) return <ErrorBox e={D.error} />; if (!D.data || !r) return <div className="empty">Loading…</div>;
  const save = async () => { try { await put('/agents/settings', { roles: { ...D.data.roles, [agent.key]: r }, off: on ? D.data.off.filter((x: string) => x !== agent.key) : [...new Set([...D.data.off, agent.key])] }); toast('Saved'); D.reload(); onSaved(); } catch (e: any) { toast(e.message, true); } };
  return <div className="card-b"><p>Tick the roles this agent may ask. They can see and fill only this agent&apos;s missing details.</p>
    <div className="agent-roles">{D.data.roles_list.map((x: any) => <label key={x.key}><input type="checkbox" checked={x.key === 'super_admin' || r.includes(x.key)} disabled={x.key === 'super_admin'} onChange={e => setR(e.target.checked ? [...r, x.key] : r.filter(k => k !== x.key))} />{x.name}</label>)}</div>
    <p className="small muted">Asks for: {D.data.fields.filter((f: any) => f.agent === agent.key).map((f: any) => hi() ? f.label_hi : f.label).join(', ')}. Aadhaar, PAN and bank numbers are never asked here.</p>
    <label className="row mb" style={{ gap: 8 }}><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} />Agent is on</label>
    <button className="btn primary" onClick={save}><I.Save size={15} />Save</button></div>;
}
