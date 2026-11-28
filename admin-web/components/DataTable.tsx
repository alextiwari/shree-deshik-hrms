'use client';
import { ReactNode, useMemo, useState } from 'react';
import { Search, ArrowUpDown, Download } from 'lucide-react';

export interface Col<T = any> { key: string; label: string; render?: (r: T) => ReactNode; num?: boolean; sort?: boolean; width?: number | string; csv?: (r: T) => any }
export function DataTable<T = any>({ rows, cols, onRow, search = true, filters, actions, pageSize = 25, empty = 'No records yet', exportName, loading }: {
  rows: T[] | null | undefined; cols: Col<T>[]; onRow?: (r: T) => void; search?: boolean; filters?: ReactNode; actions?: ReactNode; pageSize?: number; empty?: string; exportName?: string; loading?: boolean;
}) {
  const [q, setQ] = useState(''); const [sort, setSort] = useState<{ k: string; d: 1 | -1 } | null>(null); const [page, setPage] = useState(0);
  const list = useMemo(() => {
    let r = [...(rows ?? [])];
    if (q) { const s = q.toLowerCase(); r = r.filter((x: any) => Object.values(x).some(v => v != null && typeof v !== 'object' && String(v).toLowerCase().includes(s))); }
    if (sort) r.sort((a: any, b: any) => { const x = a[sort.k], y = b[sort.k]; return (x == null ? 1 : y == null ? -1 : typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.d; });
    return r;
  }, [rows, q, sort]);
  const pages = Math.max(1, Math.ceil(list.length / pageSize)); const cur = list.slice(page * pageSize, (page + 1) * pageSize);
  const exportCsv = () => {
    const esc = (v: any) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [cols.map(c => c.label).join(','), ...list.map((r: any) => cols.map(c => esc(c.csv ? c.csv(r) : r[c.key])).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `${exportName}.csv`; a.click();
  };
  return <div>
    {(search || filters || actions || exportName) && <div className="toolbar">
      {search && <div style={{ position: 'relative' }}><Search size={14} style={{ position: 'absolute', left: 9, top: 9, opacity: .5 }} /><input className="q" style={{ paddingLeft: 28 }} placeholder="Search…" value={q} onChange={e => { setQ(e.target.value); setPage(0); }} /></div>}
      {filters}<div className="right row">{exportName && <button className="btn sm" onClick={exportCsv}><Download size={13} />CSV</button>}{actions}</div>
    </div>}
    <div className="tbl-wrap"><table className="tbl"><thead><tr>{cols.map(c => <th key={c.key} className={`${c.num ? 'num' : ''} ${c.sort !== false ? 'sort' : ''}`} style={{ width: c.width }} onClick={() => c.sort !== false && setSort(s => s?.k === c.key ? { k: c.key, d: (s.d * -1) as 1 | -1 } : { k: c.key, d: 1 })}>{c.label}{sort?.k === c.key && <ArrowUpDown size={11} style={{ marginLeft: 4, verticalAlign: -1 }} />}</th>)}</tr></thead>
      <tbody>{loading && !rows ? <tr><td colSpan={cols.length} className="empty">Loading…</td></tr> : cur.length === 0 ? <tr><td colSpan={cols.length} className="empty">{empty}</td></tr> :
        cur.map((r: any, i) => <tr key={r.id ?? i} className={onRow ? 'click' : ''} onClick={() => onRow?.(r)}>{cols.map(c => <td key={c.key} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : r[c.key] ?? '—'}</td>)}</tr>)}</tbody></table></div>
    {list.length > pageSize && <div className="pager">{list.length} records<div className="right row"><button className="btn sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Prev</button>Page {page + 1} / {pages}<button className="btn sm" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}>Next</button></div></div>}
  </div>;
}
