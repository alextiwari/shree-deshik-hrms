'use client';
import { useEffect, useState } from 'react';
import { ErrorBox, useLoad, useToast } from '@/components/ui';
import { put } from '@/lib/api';

/** Help number shown under the login form on the website and in the Android app. Empty = line hidden. */
export function LoginSupportSettings() {
  const toast = useToast(); const cur = useLoad<any>('/public/login-support'); const [v, setV] = useState(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (cur.data) setV(cur.data.phone ?? ''); }, [cur.data]);
  const save = async (val: string) => { setErr(null); setBusy(true); try { const r = await put('/settings/login-support', { phone: val }); setV(r.phone ?? ''); toast(r.phone ? 'Saved ✓ – shown on the login page' : 'Cleared – line hidden'); cur.reload(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <div className="card"><div className="card-h"><h3>Login help number</h3></div><div className="card-b">
    <div className="small muted mb">Shown under the login form on the website and the Android app: “Login me dikkat? Call karein: …”. Tapping it starts a call. Leave empty to hide the line.</div>
    <ErrorBox e={err} />
    <div className="form"><label>Login support number<input value={v} onChange={e => setV(e.target.value)} placeholder="+91 98xxx xxxxx" inputMode="tel" /></label></div>
    <div className="row mt"><button className="btn" disabled={busy || !cur.data?.phone} onClick={() => save('')}>Clear</button><span className="right" /><button className="btn primary" disabled={busy} onClick={() => save(v)}>Save</button></div>
  </div></div>;
}
