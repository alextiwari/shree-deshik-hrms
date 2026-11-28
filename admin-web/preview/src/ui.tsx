import React, { useMemo, useState } from 'react';
import { Search, X, ArrowUpDown } from 'lucide-react';
import type { Any } from './store';

export function Page({ title, sub, actions, children }: Any) {
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
        {actions && <div className="row">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
export const Card = ({ title, right, children, className = '', pad = true }: Any) => (
  <section className={`card ${className}`} style={pad ? undefined : { padding: 0 }}>
    {(title || right) && <div className="card-head">{title && <h2>{title}</h2>}{right}</div>}
    {children}
  </section>
);
const TONE: Any = {
  Approved: 'ok', Paid: 'ok', Active: 'ok', Present: 'ok', Issued: 'info', Done: 'ok', Joined: 'ok', Locked: 'ok', 'In stock': 'muted', Published: 'ok',
  Pending: 'warn', 'Pending approval': 'warn', Submitted: 'warn', 'Under Review': 'warn', 'In progress': 'info', 'Submitted for approval': 'warn', Draft: 'muted', 'To do': 'muted',
  Rejected: 'bad', Overdue: 'bad', Absent: 'bad', 'Under repair': 'warn', Paused: 'muted', 'Payment Processing': 'info', 'Notice period': 'warn', Late: 'warn', 'Half day': 'warn',
  Leave: 'info', Holiday: 'muted', 'Weekly off': 'muted', Working: 'ok', 'Missed punch': 'warn', 'Leave pending': 'warn', 'Short hours': 'bad', 'Unpaid leave': 'bad', Approved_: 'ok',
};
export const Badge = ({ children, tone }: Any) => <span className={`badge ${tone || TONE[children] || 'muted'}`}>{children}</span>;

export function KPI({ icon: Icon, label, value, sub, tone = 'brand', onClick }: Any) {
  return (
    <button className={`kpi ${onClick ? 'click' : ''}`} onClick={onClick} type="button">
      <span className={`kpi-ic ${tone}`}><Icon size={18} /></span>
      <b>{value}</b><span className="muted small">{label}</span>{sub && <span className="small kpi-sub">{sub}</span>}
    </button>
  );
}

export function Table({ rows, cols, onRow, filters = [], search = true, empty = 'Nothing here yet', actions, pageSize = 12 }: Any) {
  const [q, setQ] = useState('');
  const [f, setF] = useState<Any>({});
  const [sort, setSort] = useState<Any>(null);
  const [page, setPage] = useState(0);
  const out = useMemo(() => {
    let r = rows.filter((x: Any) => !q || JSON.stringify(Object.values(x)).toLowerCase().includes(q.toLowerCase())
      || cols.some((c: Any) => String(c.text ? c.text(x) : '').toLowerCase().includes(q.toLowerCase())));
    for (const fl of filters) if (f[fl.key]) r = r.filter((x: Any) => String(fl.get(x)) === f[fl.key]);
    if (sort) {
      const c = cols[sort.i]; const g = c.sort || c.text || ((x: Any) => x[c.key]);
      r = [...r].sort((a: Any, b: Any) => (g(a) > g(b) ? 1 : g(a) < g(b) ? -1 : 0) * sort.dir);
    }
    return r;
  }, [rows, q, f, sort, cols, filters]);
  const pages = Math.max(1, Math.ceil(out.length / pageSize));
  const shown = out.slice(page * pageSize, page * pageSize + pageSize);
  return (
    <div>
      {(search || filters.length > 0 || actions) && (
        <div className="toolbar">
          {search && <label className="search"><Search size={16} /><input placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} /></label>}
          {filters.map((fl: Any) => (
            <select key={fl.key} className="inp sm" value={f[fl.key] || ''} onChange={(e) => { setF({ ...f, [fl.key]: e.target.value }); setPage(0); }}>
              <option value="">{fl.label}: all</option>
              {[...new Set(rows.map((x: Any) => String(fl.get(x))))].sort().map((v: Any) => <option key={v} value={v}>{v}</option>)}
            </select>
          ))}
          <span className="grow" />{actions}
        </div>
      )}
      <div className="table-wrap">
        <table className="t stack">
          <thead><tr>{cols.map((c: Any, i: number) => (
            <th key={c.h} className={c.right ? 'right' : ''} onClick={() => c.nosort || setSort({ i, dir: sort && sort.i === i ? -sort.dir : 1 })}>
              {c.h}{!c.nosort && <ArrowUpDown size={11} className="sort-ic" />}
            </th>))}</tr></thead>
          <tbody>
            {shown.map((r: Any, i: number) => (
              <tr key={r.id ?? i} className={onRow ? 'click' : ''} onClick={() => onRow && onRow(r)}>
                {cols.map((c: Any) => <td key={c.h} className={c.right ? 'right num' : ''}>{c.render ? c.render(r) : c.text ? c.text(r) : r[c.key]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {!out.length && <div className="empty">{empty}</div>}
      </div>
      {pages > 1 && (
        <div className="pager"><span className="muted small">{out.length} records</span>
          <button className="btn sm" disabled={!page} onClick={() => setPage(page - 1)}>‹ Prev</button>
          <span className="small">{page + 1} / {pages}</span>
          <button className="btn sm" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next ›</button></div>
      )}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }: Any) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className={`modal ${wide ? 'wide' : ''}`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="card-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// Declarative form: fields = [{k, label, type: text|number|date|time|select|textarea|check, options}]
export function Form({ fields, value, onChange, cols = 2 }: Any) {
  return (
    <div className={`form g${cols}`}>
      {fields.map((f: Any) => {
        const v = value[f.k] ?? '';
        const set = (x: Any) => onChange({ ...value, [f.k]: x });
        if (f.type === 'check') return <label key={f.k} className="check"><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} />{f.label}</label>;
        return (
          <div key={f.k} className={`field ${f.full ? 'full' : ''}`}>
            <label className="lbl" htmlFor={`f-${f.k}`}>{f.label}{f.req && <span className="req">*</span>}</label>
            {f.type === 'select' ? (
              <select id={`f-${f.k}`} className="inp" value={v} onChange={(e) => set(f.num ? Number(e.target.value) : e.target.value)}>
                {f.empty !== false && <option value="">Select…</option>}
                {f.options.map((o: Any) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>))}
              </select>
            ) : f.type === 'textarea' ? <textarea id={`f-${f.k}`} className="inp" rows={3} value={v} onChange={(e) => set(e.target.value)} />
              : <input id={`f-${f.k}`} className="inp" type={f.type || 'text'} value={v} step={f.step} onChange={(e) => set(f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />}
            {f.hint && <span className="hint">{f.hint}</span>}
          </div>
        );
      })}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: Any) {
  return <div className="tabs" role="tablist">{tabs.map((t: Any) => { const [k, l] = Array.isArray(t) ? t : [t, t]; return <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>; })}</div>;
}

export function Bars({ data, fmt = (x: number) => x, color }: Any) {
  const max = Math.max(1, ...data.map((d: Any) => d.v));
  return (
    <div className="bars">
      {data.map((d: Any) => (
        <div className="bar-row" key={d.k}>
          <span className="bar-k">{d.k}</span>
          <span className="bar-track"><i style={{ width: `${(d.v / max) * 100}%`, background: d.c || color || 'var(--brand)' }} /></span>
          <span className="bar-v num">{fmt(d.v)}</span>
        </div>
      ))}
    </div>
  );
}

export function Columns({ data, height = 150 }: Any) {
  const max = Math.max(1, ...data.map((d: Any) => d.v));
  return (
    <div className="cols" style={{ height }}>
      {data.map((d: Any) => (
        <div className="col" key={d.k} title={`${d.k}: ${d.v}`}>
          <span className="col-v small">{d.label ?? d.v}</span>
          <i style={{ height: `${(d.v / max) * 100}%`, background: d.c || 'var(--brand)' }} />
          <span className="col-k small">{d.k}</span>
        </div>
      ))}
    </div>
  );
}

export function Donut({ parts, center, sub }: Any) {
  const total = parts.reduce((a: number, p: Any) => a + p.v, 0) || 1;
  let acc = 0;
  const grad = parts.map((p: Any) => { const s = (acc / total) * 100; acc += p.v; return `${p.c} ${s}% ${(acc / total) * 100}%`; }).join(', ');
  return (
    <div className="donut-wrap">
      <div className="donut" style={{ background: `conic-gradient(${grad})` }}><div><b>{center}</b><span className="small muted">{sub}</span></div></div>
      <ul className="legend-list">{parts.map((p: Any) => <li key={p.k}><span className="dot" style={{ background: p.c }} />{p.k}<b className="num">{p.v}</b></li>)}</ul>
    </div>
  );
}

let toastSet: Any = null;
export function Toaster() {
  const [t, setT] = useState<Any>(null);
  toastSet = setT;
  if (!t) return null;
  return <div className={`toast ${t.tone || ''}`} role="status" onClick={() => setT(null)}>{t.msg}</div>;
}
export function toast(msg: string, tone = 'ok') {
  if (!toastSet) return;
  toastSet({ msg, tone });
  clearTimeout((toast as Any).h); (toast as Any).h = setTimeout(() => toastSet && toastSet(null), 3200);
}

// Built-in licensed tones are synthesised with Web Audio (no external files).
export function playTone(notes: number[] = [660, 880]) {
  try {
    const Ctx = (window as Any).AudioContext || (window as Any).webkitAudioContext;
    const ctx = new Ctx();
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const t0 = ctx.currentTime + i * 0.22;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      o.start(t0); o.stop(t0 + 0.22);
    });
    return true;
  } catch { return false; }
}
export function playSound(sound: Any) {
  if (sound.data) { try { const a = new Audio(sound.data); a.play().catch(() => toast('Audio playback blocked by the browser', 'bad')); } catch { /* ignore */ } return; }
  playTone(sound.tone);
}
export const readFile = (file: File): Promise<string> => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(file); });

export function copyText(text: string) {
  navigator.clipboard?.writeText(text).then(() => toast('Copied – paste into Excel / Google Sheets')).catch(() => toast('Copy blocked – select and copy manually', 'bad'));
}
