// Excel round trip for any list: download the current rows → change them in Excel → upload → see a preview of every
// change → apply. The apply step calls the screen's own update/create code for each row, so every existing rule
// (permissions, duplicate checks, audit, activity logs) still applies. Column A is the record ID: a row with an ID
// updates that record, a row without an ID is a new record (only where the list allows it). Nothing is deleted;
// lists with an "Active" column are switched off by writing "No".
import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';

export type SheetOpt = { value: any; label: string };
export type SheetCol = {
  key: string; label: string;
  type?: 'text' | 'number' | 'date' | 'bool' | 'enum';
  options?: SheetOpt[];     // for enum: value saved ↔ label shown in Excel
  readonly?: boolean;       // shown for reference, changes are ignored
  required?: boolean;       // may not be emptied; needed for new rows
  width?: number;
};
export type SheetSpec = { key: string; title: string; cols: SheetCol[]; allowNew?: boolean; note?: string };
export type SheetChange = { id: number; line: number; label: string; set: Record<string, { from: any; to: any }> };
export type SheetPreview = { title: string; changes: SheetChange[]; adds: { line: number; values: Record<string, any> }[]; errors: { line: number; message: string }[]; unchanged: number; rows: number };

const ID_LABEL = 'ID (do not change)';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Value as stored → what the Excel cell shows. */
function toCell(c: SheetCol, v: any) {
  if (v === null || v === undefined || v === '') return null;
  if (c.type === 'bool') return v ? 'Yes' : 'No';
  if (c.type === 'enum') return c.options?.find(o => String(o.value) === String(v))?.label ?? String(v);
  if (c.type === 'number') return Number(v);
  if (c.type === 'date') return v instanceof Date ? iso(v) : String(v).slice(0, 10);
  return String(v);
}
/** Normalised value used to compare old and new (so 1500 = "1500.00", dates by day, Yes/No). */
function norm(c: SheetCol, v: any): string {
  if (v === null || v === undefined || String(v).trim() === '') return '';
  if (c.type === 'number') return String(Number(v));
  if (c.type === 'bool') return v === true || /^(yes|y|true|1|haan|ha)$/i.test(String(v).trim()) ? 'true' : 'false';
  if (c.type === 'date') return v instanceof Date ? iso(v) : String(v).trim().slice(0, 10);
  return String(v).trim().replace(/\s+/g, ' ');
}
/** Excel cell → value to save; throws a readable message when it cannot be read. */
function fromCell(c: SheetCol, raw: any): any {
  let v: any = raw && typeof raw === 'object' && !(raw instanceof Date) ? (raw.result ?? raw.text ?? (raw.richText ? raw.richText.map((t: any) => t.text).join('') : raw.hyperlink ?? '')) : raw;
  if (v === null || v === undefined || String(v).trim() === '') return null;
  if (c.type === 'number') { const n = Number(String(v).replace(/[₹,\s]/g, '')); if (!Number.isFinite(n)) throw new Error(`${c.label}: "${v}" is not a number`); return n; }
  if (c.type === 'bool') { const s = String(v).trim(); if (/^(yes|y|true|1|haan|ha)$/i.test(s)) return true; if (/^(no|n|false|0|nahi|na)$/i.test(s)) return false; throw new Error(`${c.label}: write Yes or No`); }
  if (c.type === 'date') {
    if (v instanceof Date) return iso(v);
    const s = String(v).trim(); let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    throw new Error(`${c.label}: "${s}" is not a date (use DD-MM-YYYY)`);
  }
  if (c.type === 'enum') { const s = String(v).trim().toLowerCase(); const o = c.options?.find(x => x.label.toLowerCase() === s || String(x.value).toLowerCase() === s);
    if (!o) throw new Error(`${c.label}: "${v}" is not in the list (${(c.options ?? []).slice(0, 8).map(x => x.label).join(', ')}${(c.options?.length ?? 0) > 8 ? ', …' : ''})`); return o.value; }
  return String(v).trim();
}

/** The download: one sheet with the rows, one with the instructions and the allowed values. */
export async function sheetXlsx(spec: SheetSpec, rows: any[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(spec.title.slice(0, 31));
  ws.columns = [{ header: ID_LABEL, key: 'id', width: 12 }, ...spec.cols.map(c => ({ header: c.label + (c.readonly ? ' (view only)' : c.required ? ' *' : ''), key: c.key, width: c.width ?? Math.max(14, c.label.length + 4) }))];
  for (const r of rows) ws.addRow({ id: r.id, ...Object.fromEntries(spec.cols.map(c => [c.key, toCell(c, r[c.key])])) });
  const h = ws.getRow(1); h.font = { bold: true, color: { argb: 'FFFFFFFF' } }; h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEA580C' } };
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }];
  const grey = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } } as const;
  ['id', ...spec.cols.filter(c => c.readonly).map(c => c.key)].forEach(k => { const col = ws.getColumn(k); col.eachCell({ includeEmpty: false }, (cell, n) => { if (n > 1) cell.fill = grey as any; }); });
  spec.cols.forEach(c => { if (c.type === 'enum' && c.options?.length && c.options.length <= 40 && !c.readonly) {
    const list = c.options.map(o => o.label.replace(/[",]/g, ' ')).join(','); if (list.length < 250) for (let i = 2; i <= Math.max(rows.length + 200, 300); i++) ws.getCell(i, spec.cols.indexOf(c) + 2).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${list}"`] }; } });
  const help = wb.addWorksheet('How to use');
  help.addRows([[`${spec.title} – Excel update`], [], ['1. Change the white cells. Grey cells are for reference – changes there are ignored.'], ['2. Do not change or move the ID column.'],
    [spec.allowNew ? '3. To add a new record, add a row at the bottom and leave the ID empty.' : '3. New records cannot be added from this sheet – use the screen or its "Import" button.'],
    ['4. Nothing is deleted from this sheet.' + (spec.cols.some(c => c.key === 'is_active') ? ' Write "No" in Active to switch a record off.' : '')],
    ['5. Upload the file on the same screen → check the preview → Apply.'], ...(spec.note ? [[spec.note]] : []), [], ['Allowed values']]);
  for (const c of spec.cols.filter(x => x.type === 'enum' || x.type === 'bool' || x.type === 'date')) help.addRow([c.label, c.type === 'bool' ? 'Yes / No' : c.type === 'date' ? 'DD-MM-YYYY' : (c.options ?? []).map(o => o.label).join(', ')]);
  help.getColumn(1).width = 34; help.getColumn(2).width = 90; help.getRow(1).font = { bold: true, size: 14 };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Read an uploaded sheet and compare it with the current rows. Nothing is saved here. */
export async function sheetPreview(spec: SheetSpec, file: { buffer: Buffer } | undefined, current: any[], label: (r: any) => string): Promise<SheetPreview> {
  if (!file?.buffer?.length) throw new BadRequestException('Choose the Excel file');
  const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(file.buffer as any); } catch { throw new BadRequestException('This is not an Excel (.xlsx) file'); }
  const ws = wb.worksheets.find(w => w.name !== 'How to use'); if (!ws) throw new BadRequestException('The file has no sheet');
  // columns are found by their heading, so moved or extra columns do not matter
  const head: Record<string, number> = {}; ws.getRow(1).eachCell((cell, n) => { head[String(cell.value ?? '').replace(/\s*(\(view only\)|\*)\s*$/i, '').trim().toLowerCase()] = n; });
  const idCol = head[ID_LABEL.toLowerCase()] ?? head['id']; if (!idCol) throw new BadRequestException(`Column "${ID_LABEL}" is missing – download the sheet again from this screen`);
  const colAt = new Map(spec.cols.map(c => [c.key, head[c.label.toLowerCase()]] as [string, number | undefined]));
  const byId = new Map(current.map(r => [Number(r.id), r]));
  const out: SheetPreview = { title: spec.title, changes: [], adds: [], errors: [], unchanged: 0, rows: 0 }; const seen = new Set<number>();
  for (let n = 2; n <= ws.rowCount; n++) {
    const row = ws.getRow(n); const cells = spec.cols.map(c => colAt.get(c.key) ? row.getCell(colAt.get(c.key)!).value : null);
    const rawId = row.getCell(idCol).value; if (cells.every(v => v === null || v === undefined || String(v).trim() === '') && (rawId === null || rawId === undefined || rawId === '')) continue;
    out.rows++;
    try {
      const vals: Record<string, any> = {}; spec.cols.forEach((c, i) => { if (colAt.get(c.key)) vals[c.key] = fromCell(c, cells[i]); });
      if (rawId === null || rawId === undefined || String(rawId).trim() === '') {
        if (!spec.allowNew) throw new Error('No ID – new records cannot be added from this sheet');
        const miss = spec.cols.filter(c => c.required && !c.readonly && (vals[c.key] === null || vals[c.key] === undefined)); if (miss.length) throw new Error(`New row needs: ${miss.map(c => c.label).join(', ')}`);
        out.adds.push({ line: n, values: Object.fromEntries(Object.entries(vals).filter(([k, v]) => v !== null && !spec.cols.find(c => c.key === k)?.readonly)) }); continue;
      }
      const id = Number(rawId); const cur = byId.get(id); if (!Number.isInteger(id) || !cur) throw new Error(`ID ${rawId} is not in your list (it may belong to someone else or was removed)`);
      if (seen.has(id)) throw new Error(`ID ${id} is in the sheet twice`); seen.add(id);
      const set: SheetChange['set'] = {};
      for (const c of spec.cols) { if (c.readonly || !colAt.get(c.key)) continue; const to = vals[c.key];
        if (norm(c, to) === norm(c, cur[c.key])) continue;
        if (c.required && (to === null || to === undefined)) throw new Error(`${c.label} cannot be empty`);
        set[c.key] = { from: toCell(c, cur[c.key]), to }; }
      if (Object.keys(set).length) out.changes.push({ id, line: n, label: label(cur), set }); else out.unchanged++;
    } catch (e: any) { out.errors.push({ line: n, message: e.message ?? String(e) }); }
  }
  return out;
}

/**
 * Apply a preview: re-reads the current rows, skips a row when it was changed by someone else after the preview
 * (the "from" value no longer matches), then calls the screen's own update / create for each row.
 */
export async function sheetApply(spec: SheetSpec, body: any, current: any[], update: (id: number, set: Record<string, any>) => Promise<any>, create?: (values: Record<string, any>) => Promise<any>) {
  const changes: SheetChange[] = Array.isArray(body?.changes) ? body.changes : []; const adds: any[] = Array.isArray(body?.adds) ? body.adds : [];
  if (changes.length + adds.length > 5000) throw new BadRequestException('At most 5,000 rows at a time');
  if (adds.length && (!spec.allowNew || !create)) throw new BadRequestException('New records cannot be added from this sheet');
  const byId = new Map(current.map(r => [Number(r.id), r])); const done = { updated: 0, added: 0, skipped: [] as { line: number; message: string }[] };
  const known = new Set(spec.cols.filter(c => !c.readonly).map(c => c.key));
  for (const ch of changes) {
    const cur = byId.get(Number(ch.id)); if (!cur) { done.skipped.push({ line: ch.line, message: 'Record not found or not yours' }); continue; }
    const set: Record<string, any> = {}; let stale = false;
    for (const [k, v] of Object.entries(ch.set ?? {})) { const c = spec.cols.find(x => x.key === k); if (!c || !known.has(k)) continue;
      if (norm(c, fromCellSafe(c, v.from)) !== norm(c, cur[k])) { stale = true; break; } set[k] = v.to; }
    if (stale) { done.skipped.push({ line: ch.line, message: 'Changed by someone else after your preview – download again' }); continue; }
    if (!Object.keys(set).length) continue;
    try { await update(Number(ch.id), set); done.updated++; } catch (e: any) { done.skipped.push({ line: ch.line, message: e?.response?.message ?? e?.message ?? 'Could not save' }); }
  }
  for (const a of adds) { const vals = Object.fromEntries(Object.entries(a.values ?? {}).filter(([k]) => known.has(k)));
    try { await create!(vals); done.added++; } catch (e: any) { done.skipped.push({ line: a.line, message: e?.response?.message ?? e?.message ?? 'Could not add' }); } }
  return done;
}
function fromCellSafe(c: SheetCol, v: any) { try { return fromCell(c, v); } catch { return v; } }

/** Send the download with a safe file name. */
export function sendSheet(res: any, name: string, buf: Buffer): void {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w .-]+/g, '_')}.xlsx"`); res.end(buf);
}
