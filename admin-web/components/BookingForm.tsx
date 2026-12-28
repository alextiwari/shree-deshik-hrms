'use client';
import { inApp } from '@/lib/app-bridge';
/** Booking form – two templates (Original = company's own 12-page form, Premium = redesign). Preview, print, download, save to booking. */
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, useLoad, useToast } from '@/components/ui';
import { apiBase, fileUrl, fmtDT, post, put, token, upload } from '@/lib/api';

export const TEMPLATE_NAMES: Record<string, string> = { original: 'Original (company form)', premium: 'Premium (new design)' };

async function pdfBlob(path: string) {
  const r = await fetch(apiBase() + path, { headers: { Authorization: `Bearer ${token()}` } });
  if (!r.ok) { let m = 'Could not make the PDF'; try { m = (await r.json()).message ?? m; } catch { /* not json */ } throw new Error(m); }
  return URL.createObjectURL(await r.blob());
}

/** Template choice used while making a booking (default from settings). */
export function TemplatePick({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  const s = useLoad<any>('/settings/booking-form');
  useEffect(() => { if (!value && s.data?.default_template) onChange(s.data.default_template); }, [s.data]); // eslint-disable-line
  return <select value={value ?? s.data?.default_template ?? 'original'} onChange={e => onChange(e.target.value)}>{Object.entries(TEMPLATE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>;
}

export function BookingFormPanel({ id }: { id: number }) {
  const toast = useToast(); const l = useLoad<any>(`/crm/bookings/${id}/booking-forms`, [id]);
  const [t, setT] = useState<string | null>(null); const [url, setUrl] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<any>(null); const [edit, setEdit] = useState(false);
  const tpl = t ?? l.data?.template ?? 'original';
  const show = async () => { setBusy(true); setErr(null); try { const u = await pdfBlob(`/crm/bookings/${id}/booking-form.pdf?template=${tpl}`); if (inApp()) { const a = document.createElement('a'); a.href = u; a.download = `Booking-form-${tpl}-${id}.pdf`; a.click(); } else setUrl(u); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const print = () => { const f = document.getElementById('bf-frame') as HTMLIFrameElement | null; try { f?.contentWindow?.focus(); f?.contentWindow?.print(); } catch { if (url) window.open(url, '_blank'); } };
  const dl = () => { if (!url) return; const a = document.createElement('a'); a.href = url; a.download = `Booking-form-${tpl}-${id}.pdf`; a.click(); };
  const save = async () => { setBusy(true); try { const r = await post(`/crm/bookings/${id}/booking-form`, { template: tpl }); toast(`Saved to booking documents (version ${r.version})`); l.reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); } };
  return <div className="card card-in mt"><div className="card-h"><h3><I.FileSignature size={16} style={{ verticalAlign: -3 }} /> Booking form</h3></div><div className="card-b">
    <div className="row wrap" style={{ gap: 6 }}>
      <select value={tpl} onChange={e => { setT(e.target.value); setUrl(null); }}>{Object.entries(TEMPLATE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <button className="btn primary" disabled={busy} onClick={show}><I.Eye size={14} />{busy ? 'Making…' : 'Preview'}</button>
      <button className="btn" onClick={() => setEdit(true)}><I.Pencil size={14} />Form details</button>
      <button className="btn" disabled={busy} onClick={save}><I.Save size={14} />Save to booking</button>
    </div>
    <div className="small muted mt">Only shows the booking as it is – preview, print or save never confirms the booking or changes any payment. Aadhaar, PAN and bank numbers are written by hand on the printed form.</div>
    <ErrorBox e={err} />
    {url && <Modal size="lg" title={`Booking form – ${TEMPLATE_NAMES[tpl]}`} onClose={() => setUrl(null)} footer={<><button className="btn" onClick={dl}><I.Download size={14} />Download PDF</button><button className="btn primary" onClick={print}><I.Printer size={14} />Print</button></>}>
      <iframe id="bf-frame" src={url} title="Booking form" style={{ width: '100%', height: '70vh', border: '1px solid var(--c-border)', borderRadius: 8 }} /></Modal>}
    {l.data?.forms?.length > 0 && <div className="mt"><div className="small muted">Saved forms</div>
      {l.data.forms.map((f: any) => <div key={f.id} className="kv"><span>{`v${f.version} · `}<Badge c={f.template === 'premium' ? 'b-yellow' : 'b-blue'}>{f.template === 'premium' ? 'Premium' : 'Original'}</Badge>{` · ${fmtDT(f.generated_at)} · ${f.generated_by ?? ''}`}</span><a className="btn sm" href={fileUrl(f.file_id)} target="_blank" rel="noreferrer"><I.ExternalLink size={13} />Open</a></div>)}</div>}
    {edit && l.data && <FormDetails id={id} details={l.data.details} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); setUrl(null); l.reload(); }} />}
  </div></div>;
}

const ONE: [string, string][] = [['city', 'City'], ['pin', 'PIN'], ['occupation', 'Occupation'], ['designation', 'Designation & contact no.'], ['organisation', 'Name of organisation'], ['work_address', 'Work place (address)'], ['work_city', 'Work city']];
function FormDetails({ id, details, onClose, onSaved }: { id: number; details: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const [d, setD] = useState<any>({ ...details, co: { ...(details?.co ?? {}) } });
  const f = (k: string, label: string, co = false, type = 'text') => <div className="fld" key={(co ? 'co.' : '') + k}><label>{label}</label><input type={type} value={(co ? d.co[k] : d[k]) ?? ''} onChange={e => setD(co ? { ...d, co: { ...d.co, [k]: e.target.value } } : { ...d, [k]: e.target.value })} /></div>;
  const save = async () => { try { await put(`/crm/bookings/${id}/form-details`, d); toast('Saved'); onSaved(); } catch (e: any) { toast(e.message, true); } };
  return <Modal size="lg" title="Booking form details" onClose={onClose} footer={<button className="btn primary" onClick={save}>Save</button>}>
    <div className="note mb">Only for printing on the form. Name, mobile, email, address and date of birth come from the booking itself. Do not type Aadhaar, PAN or bank account numbers here.</div>
    <h4>Primary applicant</h4><div className="form">{f('alt_phone', 'Other mobile')}{ONE.map(([k, l]) => f(k, l))}</div>
    <h4 className="mt">Co-applicant</h4><div className="form">{f('name', 'Name', true)}{f('dob', 'Date of birth', true, 'date')}{f('phone', 'Mobile', true)}{f('email', 'Email', true)}{f('address', 'Address', true)}{ONE.map(([k, l]) => f(k, l, true))}</div>
    <h4 className="mt">Unit & payment</h4><div className="form">{f('stage', 'Stage of construction at booking')}{f('wash_area', 'Wash area')}{f('balcony_area', 'Balcony area')}{f('terrace_area', 'Terrace area')}{f('cheque_drawn_by', 'Cheque drawn by')}{f('cheque_bank', 'Cheque bank & branch')}{f('payee_name', 'Cheque in favour of')}{f('location', 'Place of signing')}</div>
  </Modal>;
}

/** Settings → Booking form (Super Admin / settings.manage). */
export function BookingFormSettings() {
  const toast = useToast(); const s = useLoad<any>('/settings/booking-form'); const [v, setV] = useState<any>(null); const d = v ?? s.data;
  const save = async (x: any) => { try { await put('/settings/booking-form', x); toast('Saved'); setV(null); s.reload(); } catch (e: any) { toast(e.message, true); } };
  const pickLogo = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg'; i.onchange = async () => { const f = i.files?.[0]; if (!f) return; try { await upload('/settings/booking-form/logo', f); toast('Logo saved'); s.reload(); } catch (e: any) { toast(e.message, true); } }; i.click(); };
  const pickProject = (pid: number) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg'; i.onchange = async () => { const f = i.files?.[0]; if (!f) return; try { await upload(`/crm/projects/${pid}/files`, f, { kind: 'logo' }); toast('Project logo saved'); s.reload(); } catch (e: any) { toast(e.message, true); } }; i.click(); };
  const pickOriginal = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'application/pdf'; i.onchange = async () => { const f = i.files?.[0]; if (!f) return; try { await upload('/settings/booking-form/original', f); toast('Form uploaded – new booking forms use it'); s.reload(); } catch (e: any) { toast(e.message, true); } }; i.click(); };
  if (!d) return <ErrorBox e={s.error} />;
  return <div className="grid g2">
    <div className="card"><div className="card-h"><h3>Booking form</h3></div><div className="card-b">
      <div className="fld"><label>Default template</label><select value={d.default_template} onChange={e => setV({ ...d, default_template: e.target.value })}>{Object.entries(TEMPLATE_NAMES).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
      <div className="fld mt"><label>Cheque / DD in favour of</label><input value={d.payee_name ?? ''} placeholder="Company name" onChange={e => setV({ ...d, payee_name: e.target.value })} /></div>
      <div className="fld mt"><label>Place of signing</label><input value={d.place ?? ''} placeholder="e.g. Vapi" onChange={e => setV({ ...d, place: e.target.value })} /></div>
      <button className="btn primary mt" disabled={!v} onClick={() => save({ default_template: d.default_template, payee_name: d.payee_name ?? '', place: d.place ?? '' })}>Save</button>
      <div className="small muted mt">The Original template is the company's own 12-page form; its wording is never changed. Each booking can still pick the other template while booking or when printing.</div>
    </div></div>
    <div className="card"><div className="card-h"><h3>Company form (PDF)</h3></div><div className="card-b">
      <div className="kv"><span>{d.original_file_id ? <>Your uploaded copy: <a href={fileUrl(d.original_file_id)} target="_blank" rel="noreferrer">{d.original_name ?? 'form.pdf'}</a></> : 'Built-in copy of the company form'}</span>
        <span className="row" style={{ gap: 6 }}><button className="btn sm" onClick={pickOriginal}><I.Upload size={13} />Upload new print</button>{d.original_file_id && <button className="btn sm" onClick={async () => { try { await post('/settings/booking-form/original/reset'); toast('Built-in form is used again'); s.reload(); } catch (e: any) { toast(e.message, true); } }}>Use built-in</button>}</span></div>
      <div className="small muted mt">If the printed form gets a new design or new terms but keeps the same 12 pages and page size, upload the new PDF here – the software fills it on the same lines. A form with a different layout cannot be filled automatically; send it to us and we will set up its fill positions.</div>
    </div></div>
    <div className="card"><div className="card-h"><h3>Logos on the form</h3></div><div className="card-b">
      <div className="kv"><span>Company logo {d.company_logo_file_id ? <a className="small" href={fileUrl(d.company_logo_file_id)} target="_blank" rel="noreferrer">view</a> : <span className="small muted">(Branding logo is used)</span>}</span>
        <span className="row" style={{ gap: 6 }}><button className="btn sm" onClick={pickLogo}><I.Upload size={13} />Upload</button>{d.company_logo_file_id && <button className="btn sm" onClick={() => save({ clear_company_logo: true })}>Use Branding logo</button>}</span></div>
      <div className="small muted mt mb">Project logos (printed on each page of that project's forms):</div>
      {(d.projects ?? []).map((p: any) => <div key={p.id} className="kv"><span>{p.name} {p.logo_file_id ? <a className="small" href={fileUrl(p.logo_file_id)} target="_blank" rel="noreferrer">view</a> : <span className="small muted">(no logo)</span>}</span><button className="btn sm" onClick={() => pickProject(p.id)}><I.Upload size={13} />{p.logo_file_id ? 'Change' : 'Upload'}</button></div>)}
      <div className="small muted mt">PNG or JPEG, up to 2 MB.</div>
    </div></div>
  </div>;
}
