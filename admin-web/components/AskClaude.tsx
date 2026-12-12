'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { Modal, useToast } from './ui';
import { get } from '@/lib/api';

/**
 * Free "Ask Claude": puts the app guide + live status (version, update result, open errors – no personal data)
 * and the question together, copies it and opens claude.ai in a new tab with the question filled in.
 */
export function AskClaude() {
  const toast = useToast(); const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const examples = ['Update fail kyun hua?', 'System Errors mein yeh error kya hai, kaise theek karein?', 'Kisi employee ko Admin rights kaise dein?', 'Payroll lock kaise karte hain?', 'Leave approval hierarchy kaise set karein?'];
  const ask = async () => {
    const question = q.trim(); if (!question) { toast('Pehle apna sawaal likhiye', true); return; }
    // open the tab right away (inside the click) so the browser does not block it as a popup
    const w = window.open('about:blank', '_blank');
    setBusy(true);
    try {
      const { text } = await get<{ text: string }>('/help/claude-context');
      const prompt = `${text}\n\nQUESTION FROM THE ADMIN:\n${question}`;
      let copied = false; try { await navigator.clipboard.writeText(prompt); copied = true; } catch { /* clipboard not allowed */ }
      // a very long link can fail in some browsers → then only the question is filled and the full text is pasted with Ctrl+V
      const full = 'https://claude.ai/new?q=' + encodeURIComponent(prompt);
      const url = full.length < 14000 ? full : 'https://claude.ai/new?q=' + encodeURIComponent(question + '\n\n(App details: paste with Ctrl+V)');
      if (w) w.location.href = url; else window.open(url, '_blank');
      toast(full.length < 14000 ? 'Claude khul gaya – Enter dabaiye' : copied ? 'Claude khul gaya – Ctrl+V se app ki details paste karke Enter dabaiye' : 'Claude khul gaya');
      setOpen(false); setQ('');
    } catch (e: any) { w?.close(); toast(e.message, true); } finally { setBusy(false); }
  };
  return <>
    <button className="iconbtn" title="Ask Claude AI" onClick={() => setOpen(true)} style={{ width: 'auto', padding: '0 10px', gap: 6, display: 'inline-flex', alignItems: 'center' }}><I.Sparkles size={16} /><span className="small">Ask Claude</span></button>
    {open && <Modal title={<><I.Sparkles size={16} style={{ verticalAlign: -2 }} /> Ask Claude AI</>} onClose={() => setOpen(false)}
      footer={<><button className="btn" onClick={() => setOpen(false)}>Cancel</button><button className="btn primary" disabled={busy} onClick={ask}><I.ExternalLink size={15} />{busy ? 'Opening…' : 'Ask in Claude'}</button></>}>
      <p className="small muted">App, update ya kisi dikkat ke baare mein kuch bhi poochhiye. Claude.ai naye tab mein khulega – app ki jaankari, version, update result aur abhi ki errors saath mein jayengi (Aadhaar, PAN, phone jaisa personal data nahi). Free hai; Claude.ai par login chahiye.</p>
      <div className="fld mt"><label>Aapka sawaal</label><textarea rows={4} autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. Kal raat ka update fail kyun hua?" onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ask(); }} /></div>
      <div className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}>{examples.map(x => <button key={x} className="btn sm" onClick={() => setQ(x)}>{x}</button>)}</div>
    </Modal>}
  </>;
}
