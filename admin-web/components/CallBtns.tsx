'use client';
// Small shared pieces for sales lists: one-tap Call / WhatsApp buttons and the payment progress bar.
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { get, inr } from '@/lib/api';
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const p10 = (p: any) => String(p ?? '').replace(/\D/g, '').slice(-10);
/** WhatsApp's own logo (green bubble with phone), so people recognise it at once. */
export function WaIcon({ size = 16, style }: { size?: number; style?: any }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flex: 'none', ...style }}><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" /></svg>;
}
/** Call and WhatsApp buttons for a phone number (opens the dialer / WhatsApp chat). */
export function CallBtns({ phone, text }: { phone: string; text?: string }) {
  const p = p10(phone); if (p.length !== 10) return null;
  return <span className="callbtns" onClick={e => e.stopPropagation()}>
    <a className="call" href={`tel:+91${p}`} title="Call" aria-label="Call"><I.Phone size={14} /></a>
    <a className="wa" href={`https://wa.me/91${p}${text ? '?text=' + encodeURIComponent(text) : ''}`} target="_blank" rel="noreferrer" title="WhatsApp" aria-label="WhatsApp"><WaIcon size={14} /></a>
  </span>;
}
/** Payment progress: green = received, red = late, amber = due in the next 30 days, grey = later. */
export function Pbar({ r }: { r: { net: number; received: number; overdue?: number; due_now?: number; due_30?: number } }) {
  const t = Math.max(Number(r.net) || 0, Number(r.received) || 0, 1); const w = (v: any) => `${Math.max(0, Math.min(100, (Number(v) || 0) / t * 100))}%`;
  return <div className="pbar" title={`Received ${cr(r.received)} of ${cr(r.net)}`}><i className="g" style={{ width: w(r.received) }} /><i className="r" style={{ width: w(r.overdue ?? r.due_now) }} /><i className="a" style={{ width: w(r.due_30) }} /></div>;
}


/**
 * Send the project kit on WhatsApp: pick English or Hindi, tick brochure / plan / location …, then
 * "Send files" shares the PDF / photo itself (phones), or "Open WhatsApp" sends the message with short links.
 */
export function WaSend({ leadId, name, onClose, onSent }: { leadId: number; name: string; onClose: () => void; onSent?: (what: string) => void }) {
  const [lang, setLang] = useState<'en' | 'hi'>('en'); const [k, setK] = useState<any>(null); const [msg, setMsg] = useState(''); const [pick, setPick] = useState<Record<string, boolean>>({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setK(null); get<any>(`/crm/leads/${leadId}/wa-kit?lang=${lang}`).then(r => { setK(r); setMsg(r.message); setPick(p => Object.keys(p).length ? p : Object.fromEntries(r.items.map((x: any) => [x.key, !!x.checked]))); }).catch(e => setErr(e.message)); }, [leadId, lang]);
  const items = (k?.items ?? []) as any[]; const chosen = items.filter(x => pick[x.key]);
  const text = [msg.trim(), ...chosen.map(x => x.text)].filter(Boolean).join('\n\n');
  const files = chosen.filter(x => x.url && x.file_id);
  const canFiles = typeof navigator !== 'undefined' && !!(navigator as any).canShare && files.length > 0;
  const shareFiles = async () => {
    setBusy(true); setErr('');
    try {
      const fs = await Promise.all(files.map(async x => { const r = await fetch(x.url); if (!r.ok) throw new Error(`${x.label}: file not found`); const b = await r.blob(); const ext = b.type.includes('pdf') ? 'pdf' : b.type.split('/')[1] || 'bin'; return new File([b], `${x.label.replace(/[^\w\- ]+/g, '').trim() || 'file'}.${ext}`, { type: b.type }); }));
      const data: any = { files: fs, text: [msg.trim(), ...chosen.filter(x => !x.file_id).map(x => x.text)].filter(Boolean).join('\n\n') };
      if (!(navigator as any).canShare(data)) throw new Error('This browser cannot share files – use Open WhatsApp');
      await (navigator as any).share(data); onSent?.(chosen.map(x => x.label).join(', '));
    } catch (e: any) { if (e?.name !== 'AbortError') setErr(e.message ?? String(e)); } finally { setBusy(false); }
  };
  return <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="modal wa-send">
    <div className="wa-send-h"><span className="wa-send-ic"><WaIcon size={22} /></span><div><b>Send on WhatsApp</b><small>{name}</small></div>
      <div className="seg2" role="group" aria-label="Language"><button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>English</button><button className={lang === 'hi' ? 'on' : ''} onClick={() => setLang('hi')} data-notr>हिंदी</button></div>
      <button className="iconbtn" onClick={onClose} aria-label="Close"><I.X size={16} /></button></div>
    <div className="modal-b">
      {err && <div className="err">{err}</div>}
      {!k ? <div className="empty">Loading…</div> : <>
        <label className="small muted">Message</label>
        <textarea value={msg} onChange={e => setMsg(e.target.value)} rows={4} data-notr />
        <div className="wa-items">{items.map(x => <label key={x.key} className={`wa-item${pick[x.key] ? ' on' : ''}`}><input type="checkbox" checked={!!pick[x.key]} onChange={e => setPick({ ...pick, [x.key]: e.target.checked })} /><span>{x.file_id ? <I.FileText size={16} /> : x.key === 'location' ? <I.MapPin size={16} /> : <I.Link2 size={16} />}{x.label}</span>{x.file_id && <small>file</small>}</label>)}
          {!items.length && <div className="small muted">No brochure or links set for this project yet – add them in Sales setup → WhatsApp kit.</div>}</div>
        <div className="wa-preview" data-notr>{text}</div>
      </>}
    </div>
    <div className="modal-f">
      <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(text); setErr(''); } catch { setErr('Copy did not work'); } }}><I.Copy size={15} />Copy</button>
      {canFiles && <button className="btn" disabled={busy || !k} onClick={shareFiles} title="Sends the PDF / photo itself (phone)"><I.Paperclip size={15} />{busy ? 'Preparing…' : `Send ${files.length} file${files.length > 1 ? 's' : ''}`}</button>}
      <a className="btn wa-btn" href={k ? `https://wa.me/91${p10(k.phone)}?text=${encodeURIComponent(text)}` : undefined} target="_blank" rel="noreferrer" onClick={() => onSent?.(chosen.map(x => x.label).join(', '))}><WaIcon size={16} />Open WhatsApp</a>
    </div></div></div>;
}

/** 🎤 Speak instead of typing (Chrome / Edge speech recognition, free). The words are added to the text. */
export function MicBtn({ onText, lang }: { onText: (t: string) => void; lang?: string }) {
  const [on, setOn] = useState(false);
  const SR = typeof window !== 'undefined' ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) : null;
  if (!SR) return null;
  const go = () => {
    if (on) return; const r = new SR(); r.lang = lang ?? (typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en-IN' : 'hi-IN'); r.interimResults = false; r.continuous = false;
    r.onresult = (e: any) => { const t = Array.from(e.results).map((x: any) => x[0].transcript).join(' ').trim(); if (t) onText(t); };
    r.onend = () => setOn(false); r.onerror = () => setOn(false); setOn(true); r.start();
  };
  return <button type="button" className={`btn sm mic-btn${on ? ' on' : ''}`} title="Speak / बोलिए" onClick={go}>{on ? <><I.Mic size={13} />…</> : <I.Mic size={13} />}</button>;
}
