'use client';
import { useEffect, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { Badge, ErrorBox, useLoad, useToast } from '@/components/ui';
import { get, post, put, download, fmtDT, today } from '@/lib/api';

/** Super Admin box: WhatsApp numbers + times for the automatic daily attendance report (names, numbers, photos). */
export function WhatsAppSettings() {
  const toast = useToast(); const cfg = useLoad<any>('/whatsapp-report/settings'); const log = useLoad<any[]>('/whatsapp-report/log');
  const [v, setV] = useState<any>(null); const [token, setToken] = useState(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const [pv, setPv] = useState<any>(null);
  useEffect(() => { if (cfg.data && !v) setV({ ...cfg.data, recipients: cfg.data.recipients?.length ? cfg.data.recipients : [{ name: '', phone: '' }], times: cfg.data.times ?? [] }); }, [cfg.data, v]);
  if (!v) return <div className="empty">Loading…</div>;
  const setR = (i: number, k: string, val: string) => setV({ ...v, recipients: v.recipients.map((r: any, j: number) => j === i ? { ...r, [k]: val } : r) });
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body: any = { enabled: v.enabled, include_photos: v.include_photos, recipients: v.recipients.filter((r: any) => r.phone.trim()), times: v.times.filter(Boolean), phone_number_id: v.phone_number_id, template_name: v.template_name, template_lang: v.template_lang };
      if (token.trim()) body.access_token = token.trim();
      const r = await put('/whatsapp-report/settings', body); setV({ ...r, recipients: r.recipients.length ? r.recipients : [{ name: '', phone: '' }] }); setToken(''); toast('WhatsApp report settings saved');
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return <div className="grid g2">
    <div className="card"><div className="card-h"><h3><WaIcon size={16} style={{ verticalAlign: -3, color: '#25D366' }} /> Daily attendance report on WhatsApp</h3>
      <label className="row small" style={{ gap: 6, marginLeft: 'auto' }}><input type="checkbox" checked={!!v.enabled} onChange={e => setV({ ...v, enabled: e.target.checked })} />Automatic sending ON</label></div>
      <div className="card-b"><ErrorBox e={err} />
        <p className="muted small" style={{ marginTop: 0 }}>At each time below, a PDF with every employee’s <b>photo, name, ID, phone, punch time and site</b> — Present / Absent / On leave / Late — goes to these WhatsApp numbers.</p>
        <h4 className="mb">WhatsApp numbers</h4>
        {v.recipients.map((r: any, i: number) => <div key={i} className="row mb" style={{ gap: 8 }}>
          <input placeholder="Name (e.g. Owner)" value={r.name} onChange={e => setR(i, 'name', e.target.value)} style={{ flex: 1 }} />
          <input placeholder="WhatsApp number e.g. 98250 12345" value={r.phone} onChange={e => setR(i, 'phone', e.target.value)} style={{ flex: 1.2 }} inputMode="tel" />
          <button className="iconbtn" title="Remove" onClick={() => setV({ ...v, recipients: v.recipients.filter((_: any, j: number) => j !== i) })}><I.Trash2 size={15} /></button></div>)}
        {v.recipients.length < 10 && <button className="btn sm" onClick={() => setV({ ...v, recipients: [...v.recipients, { name: '', phone: '' }] })}><I.Plus size={14} />Add number</button>}
        <h4 className="mt mb">Send times (IST)</h4>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{v.times.map((t: string, i: number) => <div key={i} className="row" style={{ gap: 4 }}><input type="time" value={t} onChange={e => setV({ ...v, times: v.times.map((x: string, j: number) => j === i ? e.target.value : x) })} />
          <button className="iconbtn" onClick={() => setV({ ...v, times: v.times.filter((_: string, j: number) => j !== i) })}><I.X size={14} /></button></div>)}
          {v.times.length < 6 && <button className="btn sm" onClick={() => setV({ ...v, times: [...v.times, '18:30'] })}><I.Plus size={14} />Add time</button>}</div>
        <label className="row small mt" style={{ gap: 6 }}><input type="checkbox" checked={v.include_photos !== false} onChange={e => setV({ ...v, include_photos: e.target.checked })} />Include employee photos / selfies in the PDF</label>
        <details className="mt"><summary className="b" style={{ cursor: 'pointer' }}>WhatsApp Business API connection {v.has_token ? <Badge c="b-green">connected</Badge> : <Badge c="b-amber">not connected</Badge>}</summary>
          <div className="form mt">
            <div className="fld"><label>Phone number ID (from Meta)</label><input value={v.phone_number_id ?? ''} onChange={e => setV({ ...v, phone_number_id: e.target.value })} /></div>
            <div className="fld"><label>Permanent access token {v.has_token && <span className="muted">(saved – leave blank to keep)</span>}</label><input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder={v.has_token ? '••••••••' : 'EAAG…'} autoComplete="off" /></div>
            <div className="fld"><label>Approved template name</label><input value={v.template_name ?? ''} onChange={e => setV({ ...v, template_name: e.target.value })} /></div>
            <div className="fld"><label>Template language code</label><input value={v.template_lang ?? ''} onChange={e => setV({ ...v, template_lang: e.target.value })} /></div>
          </div>
          <div className="note small mt">Template (category Utility) in WhatsApp Manager: header <b>Document</b>; body e.g. “Attendance {'{{1}}'}: Present {'{{2}}'}, Absent {'{{3}}'}, On leave {'{{4}}'}. Full list with photos attached.” Without the API you can still send with one tap using the buttons on the right.</div>
        </details>
        <div className="row mt" style={{ gap: 8 }}><button className="btn primary" disabled={busy} onClick={save}><I.Save size={15} />Save</button>
          <button className="btn" disabled={busy} onClick={async () => { try { const r = await post('/whatsapp-report/send-now', {}); toast(r.results.map((x: any) => `${x.name || x.phone}: ${x.status}${x.error ? ' – ' + x.error : ''}`).join(' · ') || 'No numbers saved', r.results.some((x: any) => x.status !== 'sent')); log.reload(); } catch (e: any) { toast(e.message, true); } }}><I.Send size={15} />Send now (API)</button></div>
      </div></div>
    <div className="card"><div className="card-h"><h3>Send with one tap / preview</h3></div><div className="card-b">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn" onClick={async () => { try { setPv(await get(`/whatsapp-report/preview?date=${today()}`)); } catch (e: any) { toast(e.message, true); } }}><I.Eye size={15} />Today’s report</button>
        <button className="btn" onClick={() => download(`/whatsapp-report/pdf?date=${today()}`)}><I.FileDown size={15} />Download PDF</button></div>
      {pv && <><div className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}><Badge c="b-green">Present {pv.counts.present}</Badge><Badge c="b-red">Absent {pv.counts.absent}</Badge><Badge c="b-blue">Leave {pv.counts.on_leave}</Badge><Badge c="b-amber">Late {pv.counts.late}</Badge></div>
        <div className="mt">{pv.share.length ? pv.share.map((s: any) => <a key={s.phone} className="btn sm mb" style={{ marginRight: 6, background: '#25D366', color: '#fff', borderColor: '#25D366' }} href={s.url} target="_blank" rel="noreferrer"><WaIcon size={14} />Send to {s.name || s.phone}</a>) : <span className="muted small">Save numbers first.</span>}</div>
        <pre className="small" style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto', background: 'var(--c-bg)', padding: 10, borderRadius: 9 }}>{pv.text}</pre></>}
      <h4 className="mt mb">Sending history</h4>
      {(log.data ?? []).slice(0, 12).map(l => <div key={l.id} className="kv small"><span>{fmtDT(l.created_at)} · {l.slot} · {l.recipient_name || l.phone}</span><span><Badge s={l.status === 'sent' ? 'approved' : l.status === 'failed' ? 'rejected' : 'draft'}>{l.status}</Badge>{l.error && <span className="muted" title={l.error}> ⓘ</span>}</span></div>)}
      {!log.data?.length && <div className="muted small">No reports sent yet.</div>}
    </div></div>
  </div>;
}
