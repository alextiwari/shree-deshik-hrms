'use client';
/** Issue #40 — birthday calendar, poster (5 styles × 5 messages, Hindi / English / Gujarati), day-before alert settings. */
import { useEffect, useRef, useState } from 'react';
import * as I from 'lucide-react';
import { Avatar, Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { apiBase, fileUrl, put, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { getLang } from '@/lib/i18n';
import { drawPoster, posterBlob, POSTER_STYLES, PosterLang } from '@/lib/poster';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayLabel = (md: string) => `${Number(md.slice(3, 5))} ${MONTHS[Number(md.slice(0, 2)) - 1]}`;
const when = (n: number) => n === 0 ? 'Today 🎂' : n === 1 ? 'Tomorrow' : `In ${n} days`;

export function PosterModal({ p, onClose }: { p: any; onClose: () => void }) {
  const { branding } = useApp(); const toast = useToast(); const ref = useRef<HTMLCanvasElement>(null);
  const [style, setStyle] = useState(0); const [msg, setMsg] = useState(0); const [lang, setLang] = useState<PosterLang>(() => (getLang() as PosterLang) || 'en'); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!ref.current) return; setBusy(true);
    drawPoster(ref.current, { name: p.name, first_name: p.first_name, designation: p.designation, photo: p.photo_file_id ? fileUrl(p.photo_file_id) : null },
      { company: branding?.company_name ?? 'Shree Deshik Infra', tagline: branding?.tagline, logo: branding?.logo_file_id ? `${apiBase()}/files/${branding.logo_file_id}` : null }, lang, style, msg).finally(() => setBusy(false));
  }, [p, style, msg, lang, branding]);
  const file = async () => new File([await posterBlob(ref.current!)], `Birthday-${p.name.replace(/[^\w]+/g, '-')}.png`, { type: 'image/png' });
  const download = async () => { try { const f = await file(); const u = URL.createObjectURL(f); const a = document.createElement('a'); a.href = u; a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); } catch (e: any) { toast(e.message ?? 'Could not make the image'); } };
  const share = async () => {
    try { const f = await file(); const n: any = navigator;
      if (n.canShare?.({ files: [f] })) await n.share({ files: [f], title: `Happy Birthday ${p.first_name ?? p.name}` });
      else { await download(); toast('Sharing is not available here – the poster was downloaded instead'); }
    } catch (e: any) { if (e?.name !== 'AbortError') toast(e.message ?? 'Could not share'); }
  };
  return <Modal size="lg" title={`Birthday poster · ${p.name}`} onClose={onClose}
    footer={<><button className="btn" onClick={download} disabled={busy}><I.Download size={14} />Download</button><button className="btn primary" onClick={share} disabled={busy}><I.Share2 size={14} />Share</button></>}>
    <div className="row mb" style={{ flexWrap: 'wrap', gap: 8 }}>
      <Tabs tabs={[['en', 'English'], ['hi', 'हिंदी'], ['gu', 'ગુજરાતી']]} value={lang} onChange={v => setLang(v as PosterLang)} />
      <select value={style} onChange={e => setStyle(Number(e.target.value))}>{POSTER_STYLES.map((s, i) => <option key={s.key} value={i}>{s.label}</option>)}</select>
      <select value={msg} onChange={e => setMsg(Number(e.target.value))}>{[0, 1, 2, 3, 4].map(i => <option key={i} value={i}>{`Message ${i + 1}`}</option>)}</select>
    </div>
    <div style={{ textAlign: 'center' }} data-notr="1"><canvas ref={ref} style={{ width: '100%', maxWidth: 420, borderRadius: 12, boxShadow: '0 6px 24px rgba(0,0,0,.18)' }} /></div>
    {!p.photo_file_id && <div className="small muted mt">No profile photo yet – a simple design with the first letter is used.</div>}
  </Modal>;
}

function Settings() {
  const { can } = useApp(); const toast = useToast(); const s = useLoad<any>('/settings/birthdays'); const [v, setV] = useState<any>(null); const [err, setErr] = useState<any>(null);
  useEffect(() => { if (s.data) setV({ notify_roles: s.data.notify_roles, announce: s.data.announce }); }, [s.data]);
  const edit = can('settings.manage', 'employees.write');
  if (s.error) return <ErrorBox e={s.error} />; if (!v) return null;
  const toggle = (k: string) => setV((o: any) => ({ ...o, notify_roles: o.notify_roles.includes(k) ? o.notify_roles.filter((x: string) => x !== k) : [...o.notify_roles, k] }));
  const save = async () => { setErr(null); try { await put('/settings/birthdays', v); toast('Saved ✓'); s.reload(); } catch (e) { setErr(e); } };
  return <div className="card"><div className="card-b">
    <b>Who gets the “birthday tomorrow” alert</b><div className="small muted mb">Sent at 9 AM, one day before.</div>
    <ErrorBox e={err} />
    <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>{s.data.roles.map((r: any) => <label key={r.key} className="row" style={{ gap: 6 }}><input type="checkbox" disabled={!edit} checked={v.notify_roles.includes(r.key)} onChange={() => toggle(r.key)} />{r.name}</label>)}</div>
    <label className="row mt" style={{ gap: 6 }}><input type="checkbox" disabled={!edit} checked={v.announce} onChange={e => setV({ ...v, announce: e.target.checked })} />On the day, tell everyone and show the birthday card in the app</label>
    {edit && <button className="btn primary mt" onClick={save}><I.Save size={14} />Save</button>}
  </div></div>;
}

export function BirthdaysPage() {
  const [month, setMonth] = useState(() => today().slice(0, 7)); const d = useLoad<any>(`/birthdays?month=${month}`, [month]);
  const [tab, setTab] = useState('upcoming'); const [poster, setPoster] = useState<any>(null);
  const row = (p: any) => <tr key={p.id}><td><div className="row" style={{ gap: 10 }}><Avatar name={p.name} photo={p.photo_file_id} /><div><b>{p.name}</b><div className="small muted">{p.designation ?? ''}{p.department ? ` · ${p.department}` : ''}</div></div></div></td>
    <td>{dayLabel(p.day)}</td><td>{p.days_left === 0 ? <Badge c="b-green">{when(0)}</Badge> : when(p.days_left)}</td>
    <td><button className="btn sm" onClick={() => setPoster(p)}><I.Image size={13} />Poster</button></td></tr>;
  const list = tab === 'upcoming' ? d.data?.upcoming : d.data?.in_month;
  return <>
    <PageHead title="Birthdays" sub="Calendar, posters and alerts. Only the day and month are shown, never the year." />
    <ErrorBox e={d.error} />
    {d.data && <div className="grid g3 mb">
      <Stat icon={<I.Cake size={20} />} label="Today" value={d.data.today_list.length} color="var(--c-success)" onClick={() => setTab('upcoming')} />
      <Stat icon={<I.CalendarClock size={20} />} label="Next 30 days" value={d.data.upcoming.length} color="var(--c-primary)" onClick={() => setTab('upcoming')} />
      <Stat icon={<I.CalendarDays size={20} />} label="This month" value={d.data.in_month.length} color="var(--c-warning)" onClick={() => setTab('month')} />
    </div>}
    <div className="card mb"><div className="card-b">
      <div className="row"><Tabs tabs={[['upcoming', 'Upcoming'], ['month', 'Month']]} value={tab} onChange={setTab} /><span className="right" />{tab === 'month' && <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} />}</div>
      <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Employee</th><th>Birthday</th><th>When</th><th></th></tr></thead><tbody>
        {list?.map(row)}{d.data && !list?.length && <tr><td colSpan={4} className="muted">No birthdays here.</td></tr>}
      </tbody></table></div>
    </div></div>
    <Settings />
    {poster && <PosterModal p={poster} onClose={() => setPoster(null)} />}
  </>;
}
