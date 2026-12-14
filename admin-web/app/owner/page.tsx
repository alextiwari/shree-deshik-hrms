'use client';
import Link from 'next/link';
import { WaIcon } from '@/components/CallBtns';
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { Avatar, Modal, useLoad } from '@/components/ui';
import { fileUrl, fmtTime, inr } from '@/lib/api';
import { getLang } from '@/lib/i18n';

const ICON: Record<string, any> = { approval: I.Inbox, meeting: I.CalendarClock, visitor: I.BellRing, stock: I.PackageMinus, task: I.AlarmClock, site: I.CloudRain };
const THOUGHTS = ['मज़बूत नींव ही ऊँची इमारत बनाती है।', 'आज का छोटा कदम, कल की बड़ी सफलता।', 'टीम साथ हो तो हर लक्ष्य आसान है।', 'गुणवत्ता से कभी समझौता नहीं।', 'समय पर काम, भरोसे की पहचान।', 'हर ईंट में मेहनत, हर घर में सपना।', 'Your Future, Our Foundation.'];

/** (86) Founder / Director: "today at a glance" — greeting, 5 big numbers, only-what-matters, meetings, site photos, celebrations. */
function Owner() {
  const d = useLoad<any>('/owner/today'); const [photo, setPhoto] = useState<string | null>(null); const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => { setNow(new Date()); }, 30000); const r = setInterval(() => d.reload(), 120000); return () => { clearInterval(t); clearInterval(r); }; }, [d.reload]);
  const o = d.data; if (!o) return <div className="empty">Loading…</div>;
  const name = o.me?.first_name ?? ''; const thought = THOUGHTS[new Date().getDate() % THOUGHTS.length];
  const card = (icon: any, label: string, big: any, sub: any, href: string, color: string) => <Link href={href} className="owner-kpi" style={{ borderTopColor: color }}>{icon}<div><div className="owner-big" style={{ color }}>{big}</div><b>{label}</b><div className="small muted">{sub}</div></div></Link>;
  return <div className="owner">
    <div className="owner-hero">
      <Avatar name={`${name} ${o.me?.last_name ?? ''}`} photo={o.me?.photo_file_id} size="lg" />
      <div style={{ flex: 1 }}><div className="owner-hello">{o.greeting}, {name} {o.me?.designation === 'Founder' || o.me?.designation === 'Director' ? 'Sir' : 'जी'} 🙏</div>
        <div className="owner-date">{now.toLocaleDateString(getLang() === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
        <div className="owner-thought">“{thought}”</div></div>
      <img src="/sdi-mark.png" alt="" className="owner-logo" />
    </div>
    <div className="owner-kpis">
      {card(<I.Users size={26} />, 'आज की हाज़िरी', `${o.attendance.present}/${o.attendance.total}`, `${o.attendance.absent} नहीं आए · ${o.attendance.on_leave} छुट्टी · ${o.attendance.late} late`, '/', '#16834A')}
      {card(<I.HardHat size={26} />, 'Sites पर', o.attendance.working, o.sites.slice(0, 3).map((s: any) => `${s.site}: ${s.n}`).join(' · ') || '—', '/tv/', '#E06A37')}
      {card(<I.ListChecks size={26} />, 'Tasks', o.tasks.done_today, `आज पूरे · ${o.tasks.overdue} देर से · ${o.tasks.to_check} check करने हैं`, '/tasks/', '#1F4FA8')}
      {card(<I.Package size={26} />, 'Material', o.material.length, o.low_stock.length ? `${o.low_stock.length} जगह stock कम` : 'आज की entries', '/materials/', '#B26A00')}
      {card(<I.IndianRupee size={26} />, 'ख़र्च', inr(o.money.expense_today), `इस महीने ${inr(o.money.expense_month)} · material ${inr(o.money.material_month)}`, '/expenses/', '#C0362C')}
      {card(<I.BellRing size={26} />, 'Visitors', o.visitors.n, o.visitors.waiting ? `${o.visitors.waiting} इंतज़ार में` : 'आज आए', '/reception/', '#7A3FB0')}
    </div>
    <div className="grid g3 mt">
      <div className="card owner-imp"><div className="card-h"><h3><I.Sparkles size={16} /> सिर्फ़ ज़रूरी बातें</h3></div><div className="card-b">
        {o.important.length === 0 && <div className="empty">सब ठीक चल रहा है ✓</div>}
        {o.important.map((x: any, i: number) => { const Ico = ICON[x.icon] ?? I.Info; return <Link key={i} href={x.link} className="owner-row"><Ico size={18} /><span style={{ flex: 1 }}>{getLang() === 'en' ? x.text_en ?? x.text : x.text}</span><I.ChevronRight size={16} /></Link>; })}
      </div></div>
      <div className="card"><div className="card-h"><h3><I.CalendarClock size={16} /> आज की meetings</h3><Link href="/meetings/" className="small muted right">सब देखें →</Link></div><div className="card-b">
        {o.meetings.length === 0 && <div className="empty">आज कोई meeting नहीं</div>}
        {o.meetings.map((m: any) => <div key={m.id} className="kv"><span><b>{fmtTime(m.start_at)}</b> {m.title}</span><span className={`badge ${m.status === 'requested' ? 'b-amber' : m.kind === 'busy' ? '' : 'b-green'}`}>{m.status === 'requested' ? 'जवाब बाकी' : m.kind === 'busy' ? 'Busy' : 'fix'}</span></div>)}
        {o.pending_meetings > 0 && <Link className="btn sm primary mt" href="/meetings/">{o.pending_meetings} request का जवाब दें</Link>}
      </div></div>
      <div className="card"><div className="card-h"><h3><I.PartyPopper size={16} /> आज के ख़ास दिन</h3></div><div className="card-b">
        {o.celebrations.length === 0 && <div className="empty">आज कोई नहीं</div>}
        {o.celebrations.map((c: any) => <div key={c.id} className="kv"><span>{c.kind === 'birthday' ? '🎂' : '🎉'} <b>{c.name}</b> {c.kind === 'birthday' ? 'का जन्मदिन' : 'की work anniversary'}</span>{c.phone && <a className="btn sm" target="_blank" rel="noreferrer" href={`https://wa.me/91${String(c.phone).replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(c.kind === 'birthday' ? `${c.name} जी, जन्मदिन की हार्दिक शुभकामनाएँ! 🎂 – Shree Deshik Infra परिवार` : `${c.name} जी, Shree Deshik Infra के साथ एक और साल पूरा होने पर बधाई! 🎉`)}`}><WaIcon size={13} />Wish</a>}</div>)}
      </div></div>
    </div>
    {o.site_photos.length > 0 && <div className="card mt"><div className="card-h"><h3><I.Camera size={16} /> Sites की ताज़ा photos</h3><Link href="/team/" className="small muted right">Site reports →</Link></div>
      <div className="owner-photos">{o.site_photos.map((s: any) => <div key={s.site} className="owner-ph"><img src={fileUrl(s.photo_ids[0])} alt="" onClick={() => setPhoto(s.photo_ids[0])} /><b>{s.site}</b><span className="small muted">{s.report_date}</span></div>)}</div></div>}
    {o.material.length > 0 && <div className="card mt"><div className="card-h"><h3><I.Package size={16} /> आज material में क्या हुआ</h3></div><div className="card-b">{o.material.map((m: any, i: number) => <div key={i} className="kv"><span>{({ in: 'आया', used: 'लगा', out: 'गया', transfer: 'भेजा', adjust: 'सुधार' } as any)[m.kind]} · <b>{m.material}</b> {m.site ? `· ${m.site}` : ''}</span><b>{Number(m.qty)} {m.unit}</b></div>)}</div></div>}
    {photo && <Modal title="Site photo" onClose={() => setPhoto(null)}><img src={fileUrl(photo)} alt="" style={{ width: '100%' }} /></Modal>}
  </div>;
}
export default function Page() { return <AdminPage><Owner /></AdminPage>; }
