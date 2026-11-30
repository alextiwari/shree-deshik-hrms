'use client';
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, useToast } from '@/components/ui';
import { get, post, put } from '@/lib/api';

/** Settings → Email: the company mailbox that sends password codes (e.g. noreply@sdihrms.com on Hostinger). */
export function MailSettings() {
  const toast = useToast(); const [v, setV] = useState<any>(null); const [pass, setPass] = useState(''); const [to, setTo] = useState(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { get('/settings/mail').then(setV).catch(setErr); }, []);
  if (!v) return <ErrorBox e={err} />;
  const save = async () => { setErr(null); try { setV(await put('/settings/mail', { host: v.host, port: Number(v.port), secure: !!v.secure, user: v.user, from_name: v.from_name, ...(pass ? { pass } : {}) })); setPass(''); toast('Saved ✓'); } catch (e) { setErr(e); } };
  const test = async () => { setErr(null); setBusy(true); try { await post('/settings/mail/test', { to }); toast('Test email sent ✓ – check the inbox'); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <div className="card" style={{ padding: 18, maxWidth: 720 }}>
    <h3 style={{ marginTop: 0 }}><I.Mail size={16} /> Email for password codes</h3>
    <div className="note mb">When someone presses <b>Forgot password</b>, a 6-digit code goes to their registered email from this mailbox. Hostinger: hPanel → Emails → create <b>noreply@sdihrms.com</b>, then enter it here. Server <b>smtp.hostinger.com</b>, port <b>465</b>, SSL on.<br />If this is empty, the request goes to HR instead (old way).</div>
    <ErrorBox e={err} />
    <div className="form">
      <label>SMTP server<input value={v.host ?? ''} onChange={e => setV({ ...v, host: e.target.value })} placeholder="smtp.hostinger.com" /></label>
      <label>Port<input type="number" value={v.port ?? 465} onChange={e => setV({ ...v, port: e.target.value })} /></label>
      <label>Email (login)<input value={v.user ?? ''} onChange={e => setV({ ...v, user: e.target.value })} placeholder="noreply@sdihrms.com" /></label>
      <label>Password{v.has_pass && <span className="small muted"> (saved – leave blank to keep)</span>}<input type="password" value={pass} onChange={e => setPass(e.target.value)} autoComplete="new-password" /></label>
      <label>Sender name<input value={v.from_name ?? ''} onChange={e => setV({ ...v, from_name: e.target.value })} placeholder="SDI HRMS" /></label>
      <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={v.secure !== false} onChange={e => setV({ ...v, secure: e.target.checked })} style={{ width: 'auto' }} />SSL (port 465)</label>
    </div>
    <div className="row mt"><button className="btn primary" onClick={save}><I.Save size={15} />Save</button><span className="right" />
      <input value={to} onChange={e => setTo(e.target.value)} placeholder="your@email.com" style={{ maxWidth: 220 }} /><button className="btn" disabled={busy || !to} onClick={test}><I.Send size={15} />Send test email</button></div>
  </div>;
}
