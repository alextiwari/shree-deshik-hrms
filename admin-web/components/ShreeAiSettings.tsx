'use client';
import { useEffect, useState } from 'react';
import { ErrorBox, useToast } from '@/components/ui';
import { get, post, put } from '@/lib/api';

/** Settings → Shree (Google Gemini). The key is typed here only; it is stored encrypted and never shown again. */
export function ShreeAiSettings() {
  const toast = useToast(); const [v, setV] = useState<any>(null); const [key, setKey] = useState(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const [test, setTest] = useState<any>(null);
  useEffect(() => { get('/assistant/ai-settings').then(setV).catch(setErr); }, []);
  if (!v) return <ErrorBox e={err} />;
  const save = async (extra: any = {}) => { setErr(null); setBusy(true); try { setV(await put('/assistant/ai-settings', { enabled: v.enabled, model: v.model, daily_limit: Number(v.daily_limit), ...(key ? { key: key.trim() } : {}), ...extra })); setKey(''); toast('Saved'); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const run = async () => { setTest(null); setBusy(true); try { setTest(await post('/assistant/ai-test')); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <div className="card" style={{ padding: 18, maxWidth: 760 }}>
    <h3 style={{ marginTop: 0 }}>Shree + Google Gemini (free plan)</h3>
    <p className="muted" style={{ marginTop: 4 }}>Shree first answers with her own rules. Only when she does not understand, the sentence goes to Gemini, which turns it into a Shree command or answers a general question (date, day, simple facts). Company figures always come from this server, with each person's own rights. Aadhaar, PAN, bank, phone numbers and emails are masked before anything leaves the server.</p>
    <div className="warn mb">Free plan: Google may use the questions to improve its products, and there is a daily limit. When the limit is reached or the internet is down, Shree keeps working with her own rules.</div>
    <ErrorBox e={err} />
    <div className="form">
      <div className="fld full"><label>Google API key {v.has_key ? <span className="badge" style={{ marginLeft: 6 }}>saved ✓</span> : null}</label><input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={v.has_key ? 'Leave empty to keep the saved key' : 'Paste the key from aistudio.google.com → Get API key'} />
        <div className="hint">Make it at <b>aistudio.google.com</b> → <b>Get API key</b> → <b>Create API key</b>. Paste it here only – never in WhatsApp or chat.</div></div>
      <div className="fld"><label>Model</label><select value={v.model} onChange={e => setV({ ...v, model: e.target.value })}>{v.models.map((m: string) => <option key={m}>{m}</option>)}</select></div>
      <div className="fld"><label>Questions per day (safety limit)</label><input type="number" min={10} value={v.daily_limit} onChange={e => setV({ ...v, daily_limit: e.target.value })} /><div className="hint">Used today: {v.used_today}</div></div>
      <label className="row full" style={{ gap: 8 }}><input type="checkbox" checked={!!v.enabled} onChange={e => setV({ ...v, enabled: e.target.checked })} /> <b>Use Gemini for Shree</b></label>
    </div>
    <div className="row mt" style={{ gap: 8 }}><button className="btn primary" disabled={busy} onClick={() => save()}>Save</button><button className="btn" disabled={busy || (!v.has_key && !key)} onClick={async () => { if (key) await save(); run(); }}>Test the key</button>
      {v.has_key && <button className="btn danger" disabled={busy} onClick={() => save({ key: '', enabled: false })}>Remove key</button>}</div>
    {test && <div className={test.ok ? 'pl-note mt' : 'err mt'}>{test.ok ? `✓ Gemini answered in ${(test.ms / 1000).toFixed(1)} s (${test.model}). Shree is ready.` : `✗ ${test.error}`}</div>}
  </div>;
}
