import ExcelJS from 'exceljs';

/** Any report (title + rows) as a neat Excel file: title, filters line, bold orange header, money / date formats, total row. */
const MONEY = /(price|value|amount|received|pending|total_due|charges|discount|business|rate|overdue_now|collected|budget|per_sqft)$/;
export async function reportXlsx(title: string, rows: any[], total?: number | null, q: Record<string, any> = {}) {
  const wb = new ExcelJS.Workbook(); wb.creator = 'SDIHRMS'; const ws = wb.addWorksheet(title.slice(0, 31).replace(/[\\/*?:[\]]/g, ' '));
  const keys = rows.length ? Object.keys(rows[0]).filter(k => k !== 'id') : [];
  const label = (k: string) => k.replace(/_/g, ' ').replace(/\bsqft\b/, '(sq ft)').replace(/\bpct\b/, '%').replace(/^./, c => c.toUpperCase());
  ws.addRow([title]).font = { bold: true, size: 14 };
  const filt = [q.from && q.to ? `Period ${q.from} to ${q.to}` : null, `Downloaded ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`, `${rows.length} rows`].filter(Boolean).join(' · ');
  ws.addRow([filt]).font = { italic: true, color: { argb: 'FF777777' } }; ws.addRow([]);
  const h = ws.addRow(keys.map(label)); h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE97039' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
  for (const r of rows) ws.addRow(keys.map(k => { const v = r[k]; if (v == null) return null; if (v instanceof Date) return v; if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(v)) { const d = new Date(v.length === 10 ? v + 'T00:00:00Z' : v); return isNaN(+d) ? v : d; } return v; }));
  keys.forEach((k, i) => {
    const col = ws.getColumn(i + 1); const isMoney = MONEY.test(k) && rows.some(r => typeof r[k] === 'number');
    col.width = Math.min(45, Math.max(10, label(k).length + 2, ...rows.slice(0, 200).map(r => String(r[k] ?? '').length + 2)));
    if (isMoney) col.numFmt = '[$₹-4009] #,##,##0'; else if (rows.some(r => r[k] instanceof Date || (typeof r[k] === 'string' && /^\d{4}-\d{2}-\d{2}/.test(r[k])))) col.numFmt = 'dd-mm-yyyy';
  });
  if (rows.length && keys.length) {
    const sums = keys.map((k, i) => i === 0 ? 'Total' : MONEY.test(k) && !/rate|per_sqft/.test(k) && rows.some(r => typeof r[k] === 'number') && rows.every(r => r[k] == null || typeof r[k] === 'number') ? rows.reduce((a, r) => a + (r[k] ?? 0), 0) : null);
    if (sums.some((v, i) => i > 0 && v != null)) { const t = ws.addRow(sums); t.font = { bold: true }; t.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDEEDD' } }; }); }
    else if (total != null) ws.addRow(['Total', total]).font = { bold: true };
  }
  ws.views = [{ state: 'frozen', ySplit: 4 }]; if (keys.length) ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: keys.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
export async function sendReportXlsx(res: any, title: string, rows: any[], total?: number | null, q: Record<string, any> = {}) {
  const buf = await reportXlsx(title, rows ?? [], total, q);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${title.replace(/[^\w ()-]+/g, '').trim() || 'report'}.xlsx"`);
  res.end(buf);
}
