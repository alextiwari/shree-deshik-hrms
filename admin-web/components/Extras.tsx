'use client';
// Two-step login setup, backups (Super Admin), site-visit QR poster.
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import QRCode from 'qrcode';
import { Badge, ErrorBox, PageHead, useLoad, useToast } from '@/components/ui';
import { download, fmtDT, post } from '@/lib/api';
import { useApp } from '@/lib/ctx';

function QrImg({ text, size = 220 }: { text: string; size?: number }) {
  const [src, setSrc] = useState(''); useEffect(() => { QRCode.toDataURL(text, { width: size, margin: 1 }).then(setSrc).catch(() => setSrc('')); }, [text, size]);
  return src ? <img src={src} width={size} height={size} alt="QR code" /> : null;
}

export function TwoStep() {
  const S = useLoad<any>('/auth/2fa'); const [setup, setSetup] = useState<any>(null); const [code, setCode] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState<any>(null); const toast = useToast();
  const start = async () => { setErr(null); try { setSetup(await post('/auth/2fa/setup')); } catch (e) { setErr(e); } };
  const enable = async () => { setErr(null); try { await post('/auth/2fa/enable', { code }); toast('Two-step login is ON'); setSetup(null); setCode(''); S.reload(); } catch (e) { setErr(e); } };
  const disable = async () => { setErr(null); try { await post('/auth/2fa/disable', { code, password: pw }); toast('Two-step login is OFF'); setCode(''); setPw(''); S.reload(); } catch (e) { setErr(e); } };
  return <><PageHead title="Two-step login" sub="Even if someone learns your password, they cannot log in without the 6-digit code from your phone. Free – uses Google Authenticator or Microsoft Authenticator (no SMS)." />
    <div className="card" style={{ maxWidth: 640 }}><div className="card-b"><ErrorBox e={err} />
      {S.data?.enabled ? <><p><Badge c="b-green">ON</Badge> Your login asks for the code from your authenticator app.</p><p className="small muted">To switch it off, enter your password and a current code.</p>
        <div className="form"><div className="fld"><label>Password</label><input type="password" value={pw} onChange={e => setPw(e.target.value)} /></div><div className="fld"><label>6-digit code</label><input inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></div></div>
        <button className="btn danger mt" disabled={!pw || code.length !== 6} onClick={disable}>Switch off</button></>
      : !setup ? <><p><Badge c="b-amber">OFF</Badge> Recommended for Super Admin, Admin, Accounts and Directors.</p><ol className="small"><li>Install <b>Google Authenticator</b> (or Microsoft Authenticator) on your phone.</li><li>Press Start and scan the QR code with that app.</li><li>Type the 6-digit code it shows.</li></ol><button className="btn primary" onClick={start}><I.ShieldCheck size={15} />Start</button></>
      : <><p>Scan this with your authenticator app:</p><QrImg text={setup.otpauth} /><p className="small muted">Can't scan? Enter this key in the app: <code data-notr>{setup.secret}</code></p>
        <div className="row"><input inputMode="numeric" maxLength={6} placeholder="6-digit code" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} style={{ width: 140 }} /><button className="btn primary" disabled={code.length !== 6} onClick={enable}>Switch on</button></div>
        <p className="small muted mt">If you lose the phone, an admin can reset it from Users.</p></>}</div></div></>;
}

export function Backups() {
  const B = useLoad<any>('/admin/backups'); const b = B.data; const st = b?.status;
  const fmt = (n: number) => n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`;
  return <><PageHead title="Backups" sub="The server makes a full backup every night (database + uploaded files) and on every update, keeps 30 days, and checks each backup can be read back. Download one now and then and keep it on Google Drive / a pen drive." />
    <ErrorBox e={B.error} />
    {b && !b.available ? <div className="card"><div className="card-b">Backups are not visible to the app on this server yet. They appear after the next update (the server shares the backup folder with the app).</div></div> : b && <>
      {st && <div className="card mb"><div className="card-b row wrap" style={{ gap: 10 }}>{st.ok ? <Badge c="b-green">Last backup readable ✓</Badge> : <Badge c="b-red">Last backup could NOT be read – check the server</Badge>}<span>{fmtDT(st.at)} · {st.file} · {fmt(st.size)} · {st.tables} tables</span></div></div>}
      <div className="card mb"><div className="card-b row wrap" style={{ gap: 10 }}>{b.offsite?.ok ? <><Badge c="b-green">Google Drive copy ✓</Badge><span>{fmtDT(b.offsite.at)} · {b.offsite.file}</span></>
        : <><Badge c="b-amber">No Google Drive copy yet</Badge><span className="small muted">One-time setup on the server: see the steps at the top of <code>deployment/offsite-backup.sh</code> (install rclone, sign in to Google Drive, run it with --install).</span></>}</div></div>
      <div className="card"><table className="tbl"><thead><tr><th>File</th><th>Made</th><th className="num">Size</th><th /></tr></thead><tbody>{b.files.map((f: any) => <tr key={f.name}><td>{f.name.startsWith('hrms') ? '🗄️ Database' : '📁 Uploaded files'} <small className="muted">{f.name}</small></td><td>{fmtDT(f.at)}</td><td className="num">{fmt(f.size)}</td><td><button className="btn sm" onClick={() => download(`/admin/backups/${f.name}`, f.name)}><I.Download size={13} />Download</button></td></tr>)}
        {!b.files.length && <tr><td colSpan={4} className="empty">No backup yet</td></tr>}</tbody></table></div>
      <p className="small muted mt">Restore (on the server): <code data-notr>pg_restore -h db -U hrms -d hrms --clean --if-exists hrms-&lt;date&gt;.dump</code>. The backup contains everyone's data – keep downloaded copies private.</p></>}</>;
}

export function VisitQrPoster() {
  const id = typeof window !== 'undefined' ? new URLSearchParams(location.search).get('project') : null; const [d, setD] = useState<any>(null); const [err, setErr] = useState<any>(null); const { branding } = useApp();
  useEffect(() => { if (id) post(`/crm/projects/${id}/visit-qr`, {}).then(setD).catch(setErr); }, [id]);
  const url = d ? (d.url.startsWith('http') ? d.url : location.origin + d.url) : '';
  return <div className="cs-print"><div className="no-print row mb" style={{ gap: 8 }}><button className="btn primary" onClick={() => window.print()}>Print poster</button><button className="btn" onClick={() => history.back()}>Back</button></div><ErrorBox e={err} />
    {d && <div className="cs-sheet" style={{ textAlign: 'center' }}><h2 style={{ marginBottom: 4 }}>{branding?.company_name ?? 'Shree Deshik Infra'}</h2><h1 style={{ margin: '4px 0' }}>{d.project}</h1>
      <h3>Welcome! Please scan to check in · कृपया scan करें · સ્કેન કરો</h3><QrImg text={url} size={360} /><p className="small muted" data-notr>{url}</p><p>Our sales team will come to meet you.</p></div>}</div>;
}

export function VisitCheckin() {
  const q = typeof window !== 'undefined' ? new URLSearchParams(location.search) : null; const pid = q?.get('p'), t = q?.get('t');
  const [p, setP] = useState<any>(null); const [f, setF] = useState<any>({ name: '', phone: '', people: 1 }); const [done, setDone] = useState(''); const [err, setErr] = useState('');
  const base = typeof window !== 'undefined' ? location.origin + '/api' : '';
  useEffect(() => { if (pid && t) fetch(`${base}/public/visit/${pid}?t=${encodeURIComponent(t)}`).then(r => r.ok ? r.json() : Promise.reject()).then(setP).catch(() => setErr('This QR is not valid any more.')); }, [pid, t, base]);
  const send = async () => { setErr(''); const r = await fetch(`${base}/public/visit/${pid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, t, people: Number(f.people) || 1 }) }); const j = await r.json().catch(() => ({})); if (r.ok) setDone(j.message); else setErr(j.message ?? 'Please try again'); };
  return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'linear-gradient(160deg,#14264B,#1f3a6e)', padding: 18 }}><div className="card" style={{ width: 'min(420px,100%)' }}><div className="card-b">
    <div className="row" style={{ gap: 10 }}><img src="/sdi-mark.png" alt="" width={44} height={44} /><div><b>Shree Deshik Infra</b><div className="small muted">{p?.name ?? ''}{p?.location ? ` · ${p.location}` : ''}</div></div></div>
    {done ? <h2 style={{ marginTop: 16 }}>🙏 {done}</h2> : err && !p ? <p className="err">{err}</p> : <><h2 style={{ marginTop: 14 }}>Welcome! 🙏</h2><p className="muted">Please tell us your name and mobile number.</p>
      <div className="fld"><label>Name</label><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></div><div className="fld"><label>Mobile</label><input inputMode="tel" maxLength={13} value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></div>
      <div className="fld"><label>How many people?</label><input type="number" min={1} max={30} value={f.people} onChange={e => setF({ ...f, people: e.target.value })} /></div>{err && <p className="err">{err}</p>}
      <button className="btn primary" style={{ width: '100%', marginTop: 10 }} disabled={!f.name.trim() || f.phone.replace(/\D/g, '').length < 10} onClick={send}>Check in</button><p className="small muted mt">Your number is used only to help you with this visit.</p></>}</div></div></div>;
}
