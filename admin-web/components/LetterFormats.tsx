'use client';
// Sales → Letter formats: write each letter in the company's own words with {placeholders}; one for all projects and/or one per project.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, PageHead, useLoad, useToast } from './ui';
import { api } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { LetterBody } from './LetterRender';

const KIND: Record<string, string> = { allotment: 'Allotment letter', possession: 'Possession letter', noc: 'NOC for bank', demand: 'Demand letter', receipt: 'Payment receipt', welcome: 'Welcome letter', cancellation: 'Cancellation letter', custom: 'Other letter' };
const SAMPLE: Record<string, string> = { buyer_name: 'Ramesh Patel', co_buyer: 'Sita Patel', phone: '98250 00000', email: 'ramesh@example.com', address: 'Vapi', unit: 'A-101', config: '3 BHK', area: '1170', project: 'Ayodhya Villa', project_location: 'Namdha, Vapi', rera: 'PR/GJ/VALSAD/…', booked_on: '01 Dec 2026',
  agreement_value: '₹25,74,000', agreement_value_words: 'Twenty Five Lakh Seventy Four Thousand', received: '₹5,00,000', balance: '₹20,74,000', plan: '10:20:70', due_total: '₹2,57,400', due_total_words: 'Two Lakh Fifty Seven Thousand Four Hundred',
  receipt_no: 'RC-0012', receipt_amount: '₹1,00,000', receipt_amount_words: 'One Lakh', receipt_mode: 'Cheque', receipt_date: '10 Dec 2026', receipt_ref: '004512', loan_bank: 'SBI Vapi', possession_date: '15 Dec 2026', today: '15 Dec 2026', company: 'Shree Deshik Infra', ref_no: 'SDI/AV/12', sales_person: 'Sales executive' };

export function LetterFormats() {
  const L = useLoad<any>('/letter-templates'); const P = useLoad<any[]>('/crm/all-projects'); const { can } = useApp(); const edit = can('settings.manage', 'crm.inventory.manage'); const toast = useToast();
  const [kind, setKind] = useState('allotment'); const [sel, setSel] = useState<any>(null); const [err, setErr] = useState<any>(null); const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const k = new URLSearchParams(location.search).get('kind'); if (k && KIND[k]) setKind(k); }, []);
  const list = (L.data?.templates ?? []).filter((t: any) => t.kind === kind);
  useEffect(() => { if (!L.data) return; const t = list[0]; setSel(t ? { ...t } : { kind, project_id: '', ...L.data.defaults[kind], isNew: true }); setErr(null); }, [kind, L.data]);
  const insert = (k: string) => { const el = ta.current; if (!el || !sel) return; const s = el.selectionStart ?? sel.body.length; const body = sel.body.slice(0, s) + `{${k}}` + sel.body.slice(el.selectionEnd ?? s); setSel({ ...sel, body }); setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = s + k.length + 2; }); };
  const save = async () => { setErr(null); try { const body = { kind, project_id: sel.project_id || null, title: sel.title, body: sel.body, footer: sel.footer, show_schedule: sel.show_schedule, show_cost_sheet: sel.show_cost_sheet };
    const r = sel.id ? await api(`/letter-templates/${sel.id}`, { method: 'PUT', body }) : await api('/letter-templates', { method: 'POST', body }); toast('Letter format saved – used from the next print'); await L.reload(); setSel({ ...r }); } catch (e) { setErr(e); } };
  const due = useMemo(() => [{ stage: 'Slab', due_date: '2026-12-20', amount: 257400, balance: 257400 }], []);
  return <><PageHead title="Letter formats" sub="Write every letter in your company's own words. Words in { } are filled from the booking when the letter is printed. **text** prints in bold." />
    <ErrorBox e={L.error} />
    <div className="pcc-tabs">{Object.entries(KIND).map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}><I.FileText size={15} />{l}{(L.data?.templates ?? []).some((t: any) => t.kind === k) && <I.CircleCheck size={13} />}</button>)}</div>
    {sel && <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', alignItems: 'start' }}>
      <div className="card"><div className="card-h"><I.PencilLine size={16} /><h3>{sel.isNew ? 'Standard text – edit and save as your format' : 'Your format'}</h3>
        {list.length > 0 && <select className="right" value={sel.id ?? ''} onChange={e => { const t = list.find((x: any) => String(x.id) === e.target.value); setSel(t ? { ...t } : { kind, project_id: '', ...L.data.defaults[kind], isNew: true }); }} style={{ width: 'auto' }}>
          {list.map((t: any) => <option key={t.id} value={t.id}>{t.project ? `${t.project} – ` : 'All projects – '}{t.title}</option>)}<option value="">+ Create another format</option></select>}</div>
        <div className="card-b"><ErrorBox e={err} /><div className="form">
          <div className="fld"><label>Title on the letter</label><input disabled={!edit} value={sel.title ?? ''} onChange={e => setSel({ ...sel, title: e.target.value })} /></div>
          <div className="fld"><label>Used for</label><select disabled={!edit} value={sel.project_id ?? ''} onChange={e => setSel({ ...sel, project_id: e.target.value })}><option value="">All projects</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>Only {p.name}</option>)}</select></div>
          <div className="fld full"><label>Letter text</label><textarea ref={ta} disabled={!edit} rows={16} value={sel.body ?? ''} onChange={e => setSel({ ...sel, body: e.target.value })} style={{ fontFamily: 'inherit', lineHeight: 1.5 }} /></div>
          <div className="fld full"><label>Line above the left signature (optional)</label><input disabled={!edit} value={sel.footer ?? ''} onChange={e => setSel({ ...sel, footer: e.target.value })} placeholder="Customer signature" /></div></div>
          {edit && <><div className="small muted mt">Click to put in the text:</div><div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>{Object.entries(L.data.placeholders).map(([k, l]: any) => <button key={k} className="btn sm" title={l} onClick={() => insert(k)}>{l}</button>)}<button className="btn sm" onClick={() => insert('due_table')}>Table of dues</button></div>
            <div className="row mt" style={{ gap: 8 }}>{!sel.isNew && <button className="btn" onClick={async () => { if (!confirm('Remove this format? The standard text will be used again.')) return; await api(`/letter-templates/${sel.id}/remove`, { method: 'POST' }); toast('Removed'); L.reload(); }}><I.Trash2 size={14} />Remove</button>}
              <button className="btn" onClick={() => setSel({ ...sel, ...L.data.defaults[kind] })}><I.RotateCcw size={14} />Standard text</button><button className="btn primary right" onClick={save}><I.Check size={15} />Save format</button></div></>}</div></div>
      <div className="card"><div className="card-h"><I.Eye size={16} /><h3>Preview with sample buyer</h3></div><div className="card-b"><div className="cs-sheet" style={{ boxShadow: 'none', margin: 0, maxWidth: 'none' }} data-notr="1">
        <h3 style={{ textAlign: 'center', letterSpacing: '.08em' }}>{sel.title}</h3><LetterBody body={sel.body ?? ''} v={SAMPLE} due={due} />
        <div className="cs-sign"><div>{sel.footer}</div><div>For Shree Deshik Infra<br /><br />Authorised signatory</div></div></div></div></div>
    </div>}</>;
}
