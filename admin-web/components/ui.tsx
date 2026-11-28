'use client';
import React, { useMemo, useState } from 'react';
import { Search, X, ArrowUpDown } from 'lucide-react';
type Any = any;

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

/** Escape closes the top-most pop-up only */
function useEscape(onClose: () => void) {
  React.useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; const all = document.querySelectorAll('[data-escape]'); const me = all[all.length - 1]; if (me && me.getAttribute('data-escape') === id.current) { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h);
  }, [onClose]);
  const id = React.useRef(Math.random().toString(36).slice(2)); return id.current;
}
export function Modal({ title, onClose, children, footer, wide }: Any) {
  const esc = useEscape(onClose);
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className={`modal ${wide ? 'wide' : ''}`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title} data-escape={esc}>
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
              <select id={`f-${f.k}`} className="inp" value={v} onChange={(e) => set(f.num ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}>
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

export const readFile = (file: File): Promise<string> => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(file); });



/** Right-side panel for record details */
export function Drawer({ title, sub, onClose, children }: Any) {
  const esc = useEscape(onClose);
  return (<><div className="overlay" onClick={onClose} /><aside className="drawer" role="dialog" aria-label={title} data-escape={esc}>
    <div className="card-head"><div><h2>{title}</h2>{sub && <div className="small muted">{sub}</div>}</div><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>{children}</aside></>);
}
export const KV = ({ items, cols = 2 }: Any) => <div className={`grid g${cols} tight`}>{items.filter(Boolean).map(([k, v]: Any) => <div className="kv" key={k}><span className="small muted">{k}</span><b>{v ?? '—'}</b></div>)}</div>;
