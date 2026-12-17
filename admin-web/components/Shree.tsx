'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { del, get, patch, post } from '@/lib/api';
import { getLang, setLang } from '@/lib/i18n';
import { chooseVoice, chosenVoice, setSpeed, speak, speed, stop, voicesFor } from '@/lib/voice';
import { seasonText, useFestNow } from './Festivals';

/** "Shree" voice assistant on the website: type or speak (mic), she answers by role and can also speak the answer. */
type Msg = { me: boolean; text: string; action?: any; confirm?: any; done?: string };
const EX = { hi: ['आज का business report दिखाओ', 'Pending payments दिखाओ', 'कितने units available हैं?', 'कल से 2 दिन की छुट्टी चाहिए', 'आज 1 घंटा late आऊँगा', 'आज किसका birthday है?', 'English में बात करो', 'आज कितने लोग आए?', 'Ayodhya पर कौन है?', 'मेरे task बताओ', 'आज की meetings', 'Sanjan पर cement कितना है?', 'आज का ख़र्च'],
  en: ["Today's business report", 'Show pending payments', 'How many units are available?', 'Leave from tomorrow for 2 days', 'I will be 1 hour late today', 'Whose birthday is today?', 'Hindi mein baat karo', 'How many present today?', 'Who is at Ayodhya?', 'My tasks', "Today's meetings", 'Cement stock at Sanjan', 'Expense today'] };

export default function Shree() {
  const lang = typeof window === 'undefined' ? 'en' : getLang(); const en = lang === 'en';
  const [open, setOpen] = useState(false);
  // "tucked": the round श्री button slides into the right edge; a small tab stays visible – tap it to bring Shree back. Remembered on this device.
  const [tucked, setTucked] = useState(false);
  useEffect(() => { try { setTucked(localStorage.getItem('sdi.shreeTucked') === '1'); } catch {} }, []);
  const tuck = (t: boolean) => { setTucked(t); if (t) setOpen(false); try { localStorage.setItem('sdi.shreeTucked', t ? '1' : '0'); } catch {} }; const [msgs, setMsgs] = useState<Msg[]>([]); const [text, setText] = useState('');
  const [conv, setConv] = useState<number | null>(null); const [busy, setBusy] = useState(false); const [listening, setListening] = useState(false); const [speak_, setSpeak] = useState(true); const [vset, setVset] = useState(false); const [hist, setHist] = useState<any[] | null>(null); const [hq, setHq] = useState(''); const [, bump] = useState(0); const fest = useFestNow();
  const rec = useRef<any>(null); const box = useRef<HTMLDivElement>(null); const router = useRouter();
  const SR = typeof window !== 'undefined' ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) : null;

  useEffect(() => { if (open && msgs.length === 0) setMsgs([{ me: false, text: (fest?.season ? seasonText(fest.season) + '\n' : '') + (en ? 'Hello! I am Shree 🙏 Press the mic and speak, or type. Ask about attendance, tasks, material, meetings, visitors – or say "Assign Vansh a task that…", "Book a meeting tomorrow at 11 am".' : 'नमस्ते! मैं Shree हूँ 🙏 Mic दबाकर बोलिए या लिखिए। हाज़िरी, task, material, meetings, visitors पूछिए – या कहिए "Vansh को task दो कि…", "कल 11 बजे meeting लगाओ"।' )}]); }, [open]);
  useEffect(() => { box.current?.scrollTo({ top: 1e6, behavior: 'smooth' }); }, [msgs, busy]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); setOpen(o => !o); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);

  const vl = (en ? 'en' : 'hi') as 'en' | 'hi';
  function say(t: string) { if (!speak_) return; speak(t, vl); }
  function act(a: any) {
    if (!a) return; const pages: Record<string, string> = { tasks: '/tasks/', approvals: '/approvals/', meetings: '/meetings/', leave: '/leave/my/', expenses: '/expenses/', payslip: '/payslips/', gps: '/gps/', settings: '/settings/', profile: '/m/', insurance: '/employees/' };
    if (a.type === 'open' && pages[a.page]) router.push(pages[a.page]); else if (a.type === 'task') router.push('/tasks/'); else if (a.type === 'meeting') router.push('/meetings/'); else if (a.type === 'go') router.push('/attendance/');
  }
  const YES = /^(haan|ha|haa|han|hanji|haanji|ji haan|yes|yeah|ok|okay|theek hai|thik hai|bhej do|bhejo|send|send it|kar do|karo|confirm|हाँ|हां|हा|जी हाँ|ठीक है|भेज दो|भेजो|कर दो)[\s!.।]*$/i;
  const NO = /^(nahi|nahin|na|no|cancel|rehne do|mat bhejo|ruko|नहीं|ना|रहने दो|मत भेजो|रुको)[\s!.।]*$/i;
  const pendingIdx = () => { for (let i = msgs.length - 1; i >= 0; i--) { if (msgs[i].me) continue; return msgs[i].confirm && !msgs[i].done ? i : -1; } return -1; };
  async function confirm(i: number) {
    const c = msgs[i].confirm; setMsgs(m => m.map((x, j) => j === i ? { ...x, done: 'sending' } : x)); setBusy(true);
    try {
      // new servers: approve the stored request (checked again on the server, done once); older servers: call the API directly
      let r: any;
      if (c.action_id) { const x = await post(`/assistant/actions/${c.action_id}/approve`, {}); if (!x.ok) throw new Error(x.error || (en ? 'Could not be done' : 'नहीं हो पाया')); r = x.result; }
      else r = await (c.method === 'PATCH' ? patch(c.path, c.body) : post(c.path, c.body));
      const no = r?.request_no ?? r?.req_no;
      const txt = `${c.success}${no ? ` (${no})` : ''}`;
      setMsgs(m => [...m.map((x, j) => j === i ? { ...x, done: 'ok' } : x), { me: false, text: txt, action: c.open ? { type: 'open', page: c.open } : undefined }]); say(txt);
    } catch (e: any) { setMsgs(m => [...m.map((x, j) => j === i ? { ...x, done: undefined } : x), { me: false, text: `⚠️ ${e.message}`, action: c.open ? { type: 'open', page: c.open } : undefined }]); }
    finally { setBusy(false); }
  }
  async function send(q: string) {
    q = q.trim(); if (!q || busy) return; setText('');
    const pi = pendingIdx();
    if (pi >= 0 && YES.test(q)) { setMsgs(m => [...m, { me: true, text: q }]); await confirm(pi); return; }
    if (pi >= 0 && NO.test(q)) { const ac = msgs[pi].confirm?.action_id; if (ac) post(`/assistant/actions/${ac}/cancel`, {}).catch(() => {}); const t = en ? 'OK, not sent.' : 'ठीक है, नहीं भेजा।'; setMsgs(m => [...m.map((x, j) => j === pi ? { ...x, done: 'cancel' } : x), { me: true, text: q }, { me: false, text: t }]); say(t); return; }
    setMsgs(m => [...m, { me: true, text: q }]); setBusy(true);
    try {
      const r = await post('/assistant/ask', { text: q, lang, save: true, ...(conv ? { conversation_id: conv } : {}) }); if (r.conversation_id) setConv(r.conversation_id);
      if (r.action?.type === 'set_lang') { setMsgs(m => [...m, { me: false, text: r.reply }]); say(r.reply); setTimeout(() => setLang(r.action.lang === 'en' ? 'en' : 'hi'), 1800); return; }
      setMsgs(m => [...m, { me: false, text: r.reply, action: r.action, confirm: r.confirm }]); say(r.reply);
    }
    catch (e: any) { setMsgs(m => [...m, { me: false, text: (en ? 'Sorry, no reply from the server: ' : 'माफ़ कीजिए, server से जवाब नहीं मिला: ') + e.message }]); }
    finally { setBusy(false); }
  }
  function mic() {
    if (!SR) { setMsgs(m => [...m, { me: false, text: en ? 'Voice needs Google Chrome or Microsoft Edge. You can type instead.' : 'आवाज़ के लिए Google Chrome या Microsoft Edge चाहिए। आप लिख भी सकते हैं।' }]); return; }
    if (listening) { rec.current?.stop(); return; }
    stop();
    const r = new SR(); rec.current = r; r.lang = en ? 'en-IN' : 'hi-IN'; r.interimResults = true; r.continuous = false;
    let final = '';
    r.onresult = (e: any) => { let t = ''; for (const x of e.results) t += x[0].transcript; setText(t); if (e.results[e.results.length - 1].isFinal) final = t; };
    r.onerror = (e: any) => { setListening(false); if (e.error === 'not-allowed') setMsgs(m => [...m, { me: false, text: en ? 'Please allow the microphone in the browser (lock icon near the address).' : 'Browser में microphone की permission दीजिए (address के पास lock icon)।' }]); };
    r.onend = () => { setListening(false); if (final.trim()) send(final); };
    setListening(true); r.start();
  }

  return <div data-notr="1">
    {tucked ? <button className="shree-tab" title="श्री" aria-label="Shree" onClick={() => tuck(false)}>श्री</button> : <div className="shree-fab-wrap">
      <button className="shree-fab" title="Shree (Ctrl + J)" aria-label="Shree" onClick={() => setOpen(!open)}>{open ? '✕' : 'श्री'}</button>
      {!open && <button className="shree-hide" title={en ? 'Hide to the side' : 'साइड में छुपाएँ'} aria-label="Hide Shree" onClick={() => tuck(true)}>›</button>}</div>}
    {open && <div className="shree-panel">
      <div className="shree-head"><div className="shree-av">श्री</div><div style={{ flex: 1 }}><b>Shree</b><div className="small" style={{ opacity: .8 }}>{en ? 'Your assistant – voice or text' : 'आपकी assistant – बोलिए या लिखिए'}</div></div>
        <button className="shree-ic" title={en ? 'Old chats' : 'पुरानी बातचीत'} onClick={async () => { if (hist) { setHist(null); return; } setHist(await get('/assistant/conversations').catch(() => [])); }}>🕘</button>
        <button className="shree-ic" title={en ? 'New chat' : 'नई बातचीत'} onClick={() => { setConv(null); setMsgs([]); }}>＋</button>
        <button className="shree-ic" title={en ? 'Speak answers' : 'जवाब बोलकर सुनाएँ'} onClick={() => { setSpeak(!speak_); stop(); }}>{speak_ ? '🔊' : '🔇'}</button>
        <button className="shree-ic" title={en ? 'Voice & speed' : 'आवाज़ और रफ़्तार'} onClick={() => setVset(!vset)}>⚙</button></div>
      {vset && <div className="shree-vset">
        <label>{en ? 'Voice' : 'आवाज़'}<select value={chosenVoice(vl)?.name ?? ''} onChange={e => { chooseVoice(vl, e.target.value); bump(x => x + 1); speak(en ? 'Namaste, I am Shree. How can I help you today?' : 'नमस्ते, मैं श्री हूँ। बताइए, आज मैं आपकी क्या मदद करूँ?', vl); }}>
          {!voicesFor(vl).length && <option value="">{en ? 'No voice in this browser' : 'इस browser में आवाज़ नहीं'}</option>}
          {voicesFor(vl).map(v => <option key={v.name} value={v.name}>{v.name.replace(/Microsoft |Google /, '')}{/natural|online/i.test(v.name) ? ' ★' : ''}</option>)}</select></label>
        <label>{en ? 'Speed' : 'रफ़्तार'}<input type="range" min={0.8} max={1.25} step={0.05} defaultValue={speed()} onChange={e => setSpeed(Number(e.target.value))} /></label>
        <button className="btn sm" onClick={() => speak(en ? 'Namaste! Today we have two follow up calls and one site visit. Shall I show them?' : 'नमस्ते! आज दो follow-up call और एक site visit है। दिखाऊँ?', vl)}>▶ {en ? 'Test' : 'सुनें'}</button>
        <div className="small" style={{ opacity: .75 }}>{en ? '★ = most natural. Microsoft Edge has the most natural free voices.' : '★ = सबसे natural आवाज़। Microsoft Edge में सबसे natural मुफ़्त आवाज़ें हैं।'}</div>
      </div>}
      {hist && <div className="shree-hist">
        <input value={hq} onChange={e => setHq(e.target.value)} onKeyDown={async e => { if (e.key === 'Enter') setHist(await get(`/assistant/conversations?q=${encodeURIComponent(hq)}`).catch(() => [])); }} placeholder={en ? 'Search old chats…' : 'पुरानी बातचीत खोजें…'} />
        {!hist.length && <div className="small" style={{ opacity: .7, padding: 8 }}>{en ? 'No saved chat yet.' : 'अभी कोई बातचीत save नहीं है।'}</div>}
        {hist.map(c => <div key={c.id} className="shree-hrow"><button onClick={async () => { const d = await get(`/assistant/conversations/${c.id}`); setConv(c.id); setMsgs(d.messages.map((m: any) => ({ me: m.role === 'user', text: m.text, done: m.meta?.action_id ? 'old' : undefined }))); setHist(null); }}>
          <b>{c.title}</b><small>{new Date(c.updated_at).toLocaleString(en ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></button>
          <button title={en ? 'Delete' : 'हटाएँ'} onClick={async () => { await del(`/assistant/conversations/${c.id}`).catch(() => {}); setHist(h => (h ?? []).filter(x => x.id !== c.id)); }}>🗑</button></div>)}
      </div>}
      <div className="shree-body" ref={box}>
        {msgs.map((m, i) => <div key={i} className={`shree-msg ${m.me ? 'me' : ''}`}><div style={{ whiteSpace: 'pre-line' }}>{m.text}</div>
          {m.confirm && !m.done && <div className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}><button className="btn sm primary" onClick={() => confirm(i)}>✓ {en ? 'Approve & do it' : 'हाँ, कर दो'}</button>
            {m.confirm.open && <button className="btn sm" onClick={() => act({ type: 'open', page: m.confirm.open })}>✏️ {en ? 'Change' : 'बदलो'}</button>}
            <button className="btn sm" onClick={() => { if (m.confirm.action_id) post(`/assistant/actions/${m.confirm.action_id}/cancel`, {}).catch(() => {}); setMsgs(x => [...x.map((y, j) => j === i ? { ...y, done: 'cancel' } : y), { me: false, text: en ? 'OK, not sent.' : 'ठीक है, नहीं भेजा।' }]); }}>{en ? 'Cancel' : 'रहने दो'}</button></div>}
          {m.done === 'ok' && <div className="small mt" style={{ color: '#16834A', fontWeight: 700 }}>✓ {en ? 'Sent' : 'भेज दिया'}</div>}
          {m.action && !m.me && <button className="btn sm mt" onClick={() => act(m.action)}>{en ? 'Open' : 'खोलें'} →</button>}</div>)}
        {busy && <div className="shree-msg"><i>{en ? 'Shree is thinking…' : 'Shree सोच रही है…'}</i></div>}
        {msgs.length <= 1 && <div className="shree-ex">{EX[en ? 'en' : 'hi'].map(e => <button key={e} onClick={() => send(e)}>{e}</button>)}</div>}
      </div>
      <form className="shree-in" onSubmit={e => { e.preventDefault(); send(text); }}>
        <button type="button" className={`shree-mic ${listening ? 'on' : ''}`} onClick={mic} title={en ? 'Speak' : 'बोलिए'}>🎤</button>
        <input value={text} onChange={e => setText(e.target.value)} placeholder={listening ? (en ? 'Listening…' : 'सुन रही हूँ…') : (en ? 'Ask Shree…' : 'Shree से पूछिए…')} />
        <button className="btn primary sm" disabled={busy || !text.trim()}>{en ? 'Send' : 'भेजें'}</button>
      </form>
    </div>}
  </div>;
}
