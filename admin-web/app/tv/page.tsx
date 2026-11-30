'use client';
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { get, fileUrl, fmtTime, token } from '@/lib/api';

/** Office TV board: full-screen, refreshes every minute. Open on the office TV / big monitor and press "Full screen". */
export default function TvBoard() {
  const [b, setB] = useState<any>(null); const [d, setD] = useState<any>(null); const [now, setNow] = useState(new Date()); const [err, setErr] = useState('');
  useEffect(() => {
    if (!token()) { location.href = '/login/'; return; }
    const load = () => Promise.all([get('/board/today'), get('/dashboard')]).then(([x, y]) => { setB(x); setD(y); setErr(''); }).catch(e => setErr(e.message));
    load(); const t1 = setInterval(load, 60000); const t2 = setInterval(() => setNow(new Date()), 1000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, []);
  const rows: any[] = b?.rows ?? []; const inNow = rows.filter(r => r.punch_in_at && !r.punch_out_at); const out = rows.filter(r => r.punch_out_at);
  const notIn = rows.filter(r => !r.punch_in_at && !r.on_leave && !['holiday', 'weekly_off'].includes(r.status)); const leave = rows.filter(r => r.on_leave);
  const bySite: Record<string, number> = {}; for (const r of [...inNow, ...out]) bySite[r.site] = (bySite[r.site] ?? 0) + 1;
  const P = ({ r, dim }: { r: any; dim?: boolean }) => <div className="tv-p" style={{ opacity: dim ? .55 : 1 }}>
    {r.photo_file_id ? <img src={fileUrl(r.photo_file_id)} alt="" /> : <div className="tv-ini">{r.name.split(' ').filter(Boolean).map((s: string) => s[0]).slice(0, 2).join('')}</div>}
    <div><b>{r.name}</b><small>{r.designation ?? ''}{r.site ? ` · ${r.site}` : ''}</small>{r.punch_in_at && <small className="tv-time">IN {fmtTime(r.punch_in_at)}{r.punch_out_at ? ` · OUT ${fmtTime(r.punch_out_at)}` : ''}</small>}</div></div>;
  return <div className="tv">
    <style>{`
      .tv { min-height: 100vh; background: #0E1B36; color: #fff; padding: 2.2vh 2.2vw; font-family: inherit; }
      .tv-head { display: flex; align-items: center; gap: 1.4vw; margin-bottom: 2vh; }
      .tv-head img { height: 6vh; } .tv-head h1 { font-size: 3.2vh; margin: 0; letter-spacing: .5px; } .tv-head .sp { flex: 1; }
      .tv-clock { font-size: 5vh; font-weight: 800; font-variant-numeric: tabular-nums; } .tv-date { font-size: 1.8vh; opacity: .7; text-align: right; }
      .tv-kpi { display: grid; grid-template-columns: repeat(5, 1fr); gap: 1.2vw; margin-bottom: 2vh; }
      .tv-kpi div { background: rgba(255,255,255,.07); border-radius: 1.4vh; padding: 1.6vh 1.4vw; } .tv-kpi b { font-size: 6vh; display: block; line-height: 1.1; } .tv-kpi span { font-size: 1.9vh; opacity: .8; }
      .tv-cols { display: grid; grid-template-columns: 2fr 1fr; gap: 1.4vw; }
      .tv-box { background: rgba(255,255,255,.05); border-radius: 1.4vh; padding: 1.6vh 1.2vw; } .tv-box h2 { font-size: 2.2vh; margin: 0 0 1.2vh; display: flex; gap: .6vw; align-items: center; opacity: .9; }
      .tv-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(17vw, 1fr)); gap: 1vh .8vw; }
      .tv-p { display: flex; gap: .8vw; align-items: center; } .tv-p img, .tv-ini { width: 5.4vh; height: 5.4vh; border-radius: 50%; object-fit: cover; flex: none; border: 2px solid #E06A37; }
      .tv-ini { background: #2B4B86; display: grid; place-items: center; font-weight: 700; font-size: 2vh; }
      .tv-p b { font-size: 1.9vh; display: block; } .tv-p small { display: block; font-size: 1.45vh; opacity: .7; } .tv-p .tv-time { color: #7EE2A8; opacity: 1; }
      .tv-site { display: flex; justify-content: space-between; font-size: 2.1vh; padding: .8vh 0; border-bottom: 1px solid rgba(255,255,255,.08); } .tv-site b { color: #F4894F; }
      .tv-btn { background: rgba(255,255,255,.1); color: #fff; border: 0; border-radius: 8px; padding: 8px 12px; cursor: pointer; }
    `}</style>
    <div className="tv-head"><img src="/sdi-mark.png" alt="" /><h1>SHREE DESHIK INFRA · Today at work</h1><div className="sp" />
      <button className="tv-btn" onClick={() => document.documentElement.requestFullscreen?.()}><I.Maximize size={16} /> Full screen</button>
      <div><div className="tv-clock">{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div><div className="tv-date">{now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div></div>
    {err && <div style={{ background: '#C0362C', padding: 10, borderRadius: 8, marginBottom: 12 }}>{err}</div>}
    <div className="tv-kpi">
      <div><b>{d?.total_employees ?? '–'}</b><span>Total staff</span></div><div style={{ background: 'rgba(22,131,74,.35)' }}><b>{d?.present ?? '–'}</b><span>Present</span></div>
      <div style={{ background: 'rgba(224,106,55,.35)' }}><b>{inNow.length}</b><span>Working now</span></div><div style={{ background: 'rgba(192,54,44,.35)' }}><b>{d?.absent ?? '–'}</b><span>Not in yet / absent</span></div>
      <div><b>{d?.on_leave ?? '–'}</b><span>On leave</span></div></div>
    <div className="tv-cols">
      <div className="tv-box"><h2><I.HardHat size={18} /> Working now ({inNow.length})</h2><div className="tv-grid">{inNow.map(r => <P key={r.id} r={r} />)}</div>
        {out.length > 0 && <><h2 style={{ marginTop: '2vh' }}><I.LogOut size={18} /> Done for today ({out.length})</h2><div className="tv-grid">{out.map(r => <P key={r.id} r={r} dim />)}</div></>}</div>
      <div style={{ display: 'grid', gap: '1.4vw', alignContent: 'start' }}>
        <div className="tv-box"><h2><I.MapPin size={18} /> Site-wise present</h2>{Object.entries(bySite).sort((a, b) => b[1] - a[1]).map(([s, n]) => <div className="tv-site" key={s}><span>{s}</span><b>{n}</b></div>)}{!Object.keys(bySite).length && <div style={{ opacity: .6 }}>No one yet</div>}</div>
        <div className="tv-box"><h2><I.UserX size={18} /> Not in yet ({notIn.length})</h2><div style={{ display: 'grid', gap: '1vh' }}>{notIn.slice(0, 12).map(r => <P key={r.id} r={r} dim />)}</div>{notIn.length > 12 && <div style={{ opacity: .6, marginTop: 6 }}>+{notIn.length - 12} more</div>}</div>
        {leave.length > 0 && <div className="tv-box"><h2><I.Plane size={18} /> On leave</h2>{leave.map(r => <P key={r.id} r={r} dim />)}</div>}
      </div>
    </div>
    <div style={{ opacity: .4, fontSize: '1.3vh', marginTop: '1.5vh' }}>Updates every minute · SDI HRMS</div>
  </div>;
}
