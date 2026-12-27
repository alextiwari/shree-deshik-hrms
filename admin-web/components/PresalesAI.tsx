'use client';
// Pre-sales → AI calling & messages (API: backend/src/modules/presales.ts): brochure requests that need an OK, WhatsApp messages
// around the site visit, what the AI learned on each call, and the settings.
import { ReactNode, useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { post, put } from '@/lib/api';
import { LeadModal } from './Crm';

const KIND: Record<string, string> = { brochure: 'Brochure', visit_fixed: 'Visit fixed', visit_day: 'Reminder – day before', visit_soon: 'Reminder – 2 hours before', thanks: 'Thank you after the visit' };
const CALL: Record<string, [string, string]> = { queued: ['Waiting', 'b-amber'], calling: ['On call', 'b-blue'], done: ['Talked', 'b-green'], no_answer: ['Not picked up', 'plain'], failed: ['Failed', 'b-red'], cancelled: ['Stopped', 'plain'] };
const FIELD: [string, string][] = [['requirement', 'Requirement'], ['budget', 'Budget'], ['purpose', 'Purpose'], ['timeline', 'When to buy'], ['loan', 'Home loan'], ['visit_date', 'Visit date'], ['visit_time', 'Visit time'], ['brochure', 'Brochure']];
const when = (d: any) => d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

function LeadLine({ r, open }: { r: any; open: (id: number) => void }) {
  return <div className="ps-lead"><button className="link-btn" onClick={() => open(r.lead_id)} data-notr><b>{r.lead_name}</b></button><span className="small muted" data-notr>{r.phone}{r.project ? ` · ${r.project}` : ''}</span></div>;
}

export function PresalesAI() {
  const H = useLoad<any>('/crm/presales'); const [tab, setTab] = useState('ok'); const [lead, setLead] = useState<number | null>(null); const h = H.data;
  return <>
    <PageHead title="AI calling & messages" sub="AI calls every new enquiry, asks what the customer needs and fixes the site visit. A brochure goes out only after your OK." />
    <ErrorBox e={H.error} />
    {h?.last_error && <div className="err"><b>The calling service has a problem:</b> <span>{h.last_error}</span></div>}
    {h && <div className="grid g4 mb">
      <Stat icon={<I.FileCheck2 />} label="Brochure – waiting for OK" value={h.needs_ok} color="#E8611A" onClick={() => setTab('ok')} />
      <Stat icon={<I.MessageCircle />} label="Messages to send" value={h.to_send} color="#12A150" onClick={() => setTab('send')} />
      <Stat icon={<I.PhoneCall />} label="AI talked – 7 days" value={h.talked7} onClick={() => setTab('calls')} />
      <Stat icon={<I.MapPin />} label="Visits fixed by AI – 7 days" value={h.visits7} color="#2563EB" onClick={() => setTab('calls')} /></div>}
    {h && <div className="ps-state mb"><State on={h.calling_ready} yes="AI calling is on" no="AI calling is off" /><State on={h.wa_ready} yes="WhatsApp sends by itself" no="WhatsApp: send with one tap" />
      {h.can_manage && <button className="btn sm" onClick={() => setTab('set')}><I.Settings size={14} />Settings</button>}</div>}
    <div className="card"><div style={{ padding: '0 14px' }}><Tabs value={tab} onChange={setTab} tabs={[['ok', 'Brochure requests'], ['send', 'To send'], ['done', 'Finished'], ['calls', 'AI calls'], ...(h?.can_manage ? [['set', 'Settings'] as [string, string]] : [])]} /></div>
      {tab === 'calls' ? <Calls open={setLead} reload={H.reload} /> : tab === 'set' ? <Settings onSaved={H.reload} /> : <Messages key={tab} tab={tab} canOk={!!h?.can_ok} open={setLead} reload={H.reload} />}</div>
    {lead && <LeadModal id={lead} onClose={() => setLead(null)} />}
  </>;
}
function State({ on, yes, no }: { on: boolean; yes: string; no: string }) { return <span className={`badge ${on ? 'b-green' : 'b-amber'}`}>{on ? yes : no}</span>; }

function Messages({ tab, canOk, open, reload }: { tab: string; canOk: boolean; open: (id: number) => void; reload: () => void }) {
  const L = useLoad<any[]>(`/crm/presales/messages?tab=${tab}`); const M = useLoad<any>(tab === 'ok' ? '/crm/meta' : null); const toast = useToast(); const [busy, setBusy] = useState(0); const [proj, setProj] = useState<Record<number, string>>({}); const [err, setErr] = useState<any>(null);
  const run = async (id: number, f: () => Promise<any>, msg: string | ((r: any) => string)) => { setBusy(id); setErr(null); try { const r = await f(); toast(typeof msg === 'string' ? msg : msg(r)); L.reload(); reload(); } catch (e) { setErr(e); } finally { setBusy(0); } };
  if (L.error) return <ErrorBox e={L.error} />; if (!L.data) return <div className="empty">Loading…</div>;
  if (!L.data.length) return <div className="empty">{tab === 'ok' ? 'No brochure request is waiting.' : tab === 'send' ? 'No message is waiting.' : 'Nothing here yet.'}</div>;
  return <div className="ps-list"><ErrorBox e={err} />{L.data.map(r => <article key={r.id} className="ps-item">
    <div className="ps-top"><LeadLine r={r} open={open} />{tab !== 'ok' && <span className="badge plain">{KIND[r.kind]}</span>}{r.status === 'failed' && <Badge c="b-red">Failed</Badge>}{r.status === 'sent' && <Badge c="b-green">Sent</Badge>}{r.status === 'skipped' && <Badge c="plain">Not sent</Badge>}</div>
    <div className="small muted">{tab === 'ok' ? <><span>Asked on</span> <span>{r.asked_via}</span> · {when(r.created_at)}{r.owner_name ? <> · <span data-notr>{r.owner_name}</span></> : null}</> : <>{r.visit_at && <><span>Visit</span> {when(r.visit_at)} · </>}{when(r.sent_at ?? r.created_at)}</>}</div>
    <p className="ps-body" data-notr>{r.body}</p>{r.error && <p className="small" style={{ color: 'var(--c-danger)', margin: 0 }}>{r.error}</p>}
    {tab === 'ok' && (canOk ? <div className="row wrap" style={{ gap: 8 }}>
      <select aria-label="Project" value={proj[r.id] ?? r.project_id ?? ''} onChange={e => setProj({ ...proj, [r.id]: e.target.value })}><option value="">Choose the project…</option>{(M.data?.projects ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <button className="btn primary" disabled={busy === r.id} onClick={() => run(r.id, () => post(`/crm/presales/messages/${r.id}/ok`, { project_id: Number(proj[r.id] ?? r.project_id) || undefined }), x => x.status === 'sent' ? 'Brochure sent on WhatsApp' : x.status === 'failed' ? 'WhatsApp could not send it – see To send' : 'OK saved – now send it from To send')}><I.Check size={15} />OK, send the brochure</button>
      <button className="btn" disabled={busy === r.id} onClick={() => run(r.id, () => post(`/crm/presales/messages/${r.id}/no`), 'Request closed')}><I.X size={15} />Do not send</button></div> : <p className="small muted">Your manager will say OK.</p>)}
    {tab === 'send' && r.status !== 'queued' && r.status !== 'sending' && <div className="row wrap" style={{ gap: 8 }}>
      {r.whatsapp && <a className="btn wa-btn" target="_blank" rel="noreferrer" href={`https://wa.me/91${r.whatsapp}?text=${encodeURIComponent(r.body)}`}><I.MessageCircle size={15} />Open in WhatsApp</a>}
      <button className="btn" disabled={busy === r.id} onClick={() => run(r.id, () => post(`/crm/presales/messages/${r.id}/sent`), 'Marked as sent')}><I.CheckCheck size={15} />I have sent it</button>
      {r.status === 'failed' && <button className="btn" disabled={busy === r.id} onClick={() => run(r.id, () => post(`/crm/presales/messages/${r.id}/retry`), x => x.status === 'sent' ? 'Sent on WhatsApp' : 'Still not sent')}><I.RotateCw size={15} />Try again</button>}
      <button className="btn ghost" disabled={busy === r.id} onClick={() => run(r.id, () => post(`/crm/presales/messages/${r.id}/no`), 'Removed from the list')}>Do not send</button></div>}
    {tab === 'send' && r.status === 'queued' && <p className="small muted">Goes out by itself between 8 am and 9 pm.</p>}
  </article>)}</div>;
}

function Calls({ open, reload }: { open: (id: number) => void; reload: () => void }) {
  const L = useLoad<any[]>('/crm/presales/calls'); const toast = useToast(); const [see, setSee] = useState<any>(null);
  if (L.error) return <ErrorBox e={L.error} />; if (!L.data) return <div className="empty">Loading…</div>; if (!L.data.length) return <div className="empty">No AI call yet.</div>;
  const stop = async (id: number) => { try { await post(`/crm/presales/calls/${id}/cancel`); toast('Call stopped'); L.reload(); reload(); } catch (e: any) { toast(e.message, true); } };
  return <div className="ps-list">{L.data.map(a => <article key={a.id} className="ps-item">
    <div className="ps-top"><LeadLine r={a} open={open} /><Badge c={CALL[a.status][1]}>{CALL[a.status][0]}</Badge>{a.attempt > 1 && <span className="badge plain">Try {a.attempt}</span>}</div>
    <div className="small muted">{when(a.ended_at ?? a.started_at ?? a.due_at)}{a.duration_sec ? ` · ${Math.floor(a.duration_sec / 60)}:${String(a.duration_sec % 60).padStart(2, '0')}` : ''}</div>
    {a.result && <div className="ps-facts">{FIELD.filter(([k]) => a.result[k]).map(([k, l]) => <div key={k}><span className="small muted">{l}</span><b data-notr>{a.result[k]}</b></div>)}</div>}
    {a.error && <p className="small muted" style={{ margin: 0 }}>{a.error}</p>}
    {(a.transcript || a.status === 'queued') && <div className="row wrap" style={{ gap: 8 }}>{a.transcript && <button className="btn sm" onClick={() => setSee(a)}><I.FileText size={14} />Read the talk</button>}
      {a.recording_url && <a className="btn sm" href={a.recording_url} target="_blank" rel="noreferrer"><I.Play size={14} />Listen</a>}{a.status === 'queued' && <button className="btn sm" onClick={() => stop(a.id)}><I.PhoneOff size={14} />Do not call</button>}</div>}
  </article>)}{see && <Modal title={see.lead_name} size="lg" onClose={() => setSee(null)}><pre className="ps-talk" data-notr>{see.transcript}</pre></Modal>}</div>;
}

function F({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) { return <label className="fld"><span>{label}</span>{children}{hint && <span className="small muted">{hint}</span>}</label>; }
function Copy({ text, label }: { text: string; label: string }) { const toast = useToast(); return <button type="button" className="btn sm" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Could not copy', true))}><I.Copy size={14} />{label}</button>; }

function Settings({ onSaved }: { onSaved: () => void }) {
  const D = useLoad<any>('/crm/presales/settings'); const [f, setF] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const toast = useToast();
  useEffect(() => { if (D.data) setF({ ...D.data, api_key: '' }); }, [D.data]);
  if (D.error) return <ErrorBox e={D.error} />; if (!f) return <div className="empty">Loading…</div>;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  const save = async () => { setBusy(true); setErr(null); try {
    await put('/crm/presales/settings', { calling: f.calling, registered: f.registered, agent_id: f.agent_id || undefined, from_number: f.from_number ?? '', ...(f.api_key ? { api_key: f.api_key } : {}), start: f.start, end: f.end, max_per_day: f.max_per_day, attempts: f.attempts, retry_hours: f.retry_hours, consent_days: f.consent_days,
      sources: f.sources, messages: f.messages, wa_auto: f.wa_auto, owner_ok: f.owner_ok, lang: f.lang, templates: f.templates, texts: f.texts }); toast('Saved'); D.reload(); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <div className="card-b ps-set">
    <section><h3>1. AI calling</h3>
      <p className="muted"><span>Calls are made by an outside paid service. Make an account there, copy the talk below into the agent, add the answers it must return, then enter its details here.</span> <a href="https://www.bolna.ai" target="_blank" rel="noreferrer" data-notr>Bolna (bolna.ai)</a></p>
      <div className="row wrap" style={{ gap: 8 }}><Copy text={f.script} label="Copy the talk" /><Copy text={f.fields.map((x: any) => `${x.name}: ${x.ask}`).join('\n')} label="Copy the answers list" /></div>
      <details><summary>See the talk</summary><pre className="ps-talk" data-notr>{f.script}</pre></details>
      <div className="ps-grid"><F label="Agent ID"><input value={f.agent_id} onChange={set('agent_id')} autoComplete="off" /></F>
        <F label="Key of the calling service" hint={f.has_key ? 'A key is saved. Leave empty to keep it.' : 'Stored encrypted. Never send it to anyone in a chat.'}><input type="password" value={f.api_key} onChange={set('api_key')} autoComplete="new-password" /></F>
        <F label="Caller number (140 / 1600 series)" hint="With country code"><input value={f.from_number ?? ''} onChange={set('from_number')} inputMode="tel" /></F>
        <F label="Calls start at"><input type="time" value={f.start} onChange={set('start')} /></F><F label="Calls end at"><input type="time" value={f.end} onChange={set('end')} /></F>
        <F label="Most calls in one day"><input type="number" min={1} max={1000} value={f.max_per_day} onChange={set('max_per_day')} /></F>
        <F label="Tries when nobody picks up"><input type="number" min={1} max={5} value={f.attempts} onChange={set('attempts')} /></F><F label="Hours between tries"><input type="number" min={1} max={48} value={f.retry_hours} onChange={set('retry_hours')} /></F>
        <F label="Call only within days of the enquiry"><input type="number" min={1} max={30} value={f.consent_days} onChange={set('consent_days')} /></F></div>
      <b>Call new leads from</b><div className="ps-src">{f.all_sources.map((x: string) => <label key={x}><input type="checkbox" checked={f.sources.includes(x)} onChange={e => setF({ ...f, sources: e.target.checked ? [...f.sources, x] : f.sources.filter((y: string) => y !== x) })} /><span>{x}</span></label>)}</div>
      <label className="ps-tick"><input type="checkbox" checked={f.registered} onChange={set('registered')} /><span>Our AI calls are declared to the telecom operator on DLT and we use a permitted number series.</span></label>
      <label className="ps-tick"><input type="checkbox" checked={f.calling} onChange={set('calling')} /><b>AI calling on</b></label>
    </section>
    <section><h3>2. WhatsApp messages</h3>
      <label className="ps-tick"><input type="checkbox" checked={f.messages} onChange={set('messages')} /><span>Prepare visit messages: visit fixed, reminders and thank you</span></label>
      <label className="ps-tick"><input type="checkbox" checked={f.wa_auto} onChange={set('wa_auto')} /><span>Send them by themselves (needs WhatsApp Business and approved templates)</span></label>
      {!f.wa_connected && <p className="small muted">WhatsApp Business is not connected yet: System Settings → WhatsApp report. Until then every message waits in To send and goes out with one tap.</p>}
      <label className="ps-tick"><input type="checkbox" checked={f.owner_ok} onChange={set('owner_ok')} /><span>The sales person of the lead may also say OK for a brochure</span></label>
      <F label="Language of the messages"><select value={f.lang} onChange={e => setF({ ...f, lang: e.target.value, texts: {} })}><option value="hi">Hindi</option><option value="en">English</option></select></F>
      <p className="small muted">Make a template with the same text in WhatsApp Manager and write its name here. Keep the places like {'{{1}}'}.</p>
      {Object.keys(KIND).map(k => <div key={k} className="ps-msg"><div className="ps-top"><b>{KIND[k]}</b><Copy text={f.texts[k] || f.defaults[f.lang][k]} label="Copy text" /></div>
        <textarea rows={3} aria-label={KIND[k]} value={f.texts[k] ?? f.defaults[f.lang][k]} onChange={e => setF({ ...f, texts: { ...f.texts, [k]: e.target.value } })} />
        <input aria-label="Template name" placeholder="Template name" value={f.templates[k] ?? ''} onChange={e => setF({ ...f, templates: { ...f.templates, [k]: e.target.value } })} autoComplete="off" /></div>)}
    </section>
    <ErrorBox e={err} /><button className="btn primary" onClick={save} disabled={busy}><I.Save size={15} />Save</button>
  </div>;
}
