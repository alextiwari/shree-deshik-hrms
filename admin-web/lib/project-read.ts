// Reads project files inside the browser (free, nothing is sent to any outside service): works out what each file is,
// pulls the text out of PDFs (and reads picture-only pages), and finds project facts in that text – RERA no., survey no.,
// areas, BHK types, amenities, specifications, location advantages, possession date and unit lists.
import { parsePlanText } from '@/components/SmartUpload';

export type Kind = 'excel' | 'pdf' | 'image' | 'video' | 'model' | 'other';
export const kindOf = (f: File): Kind => {
  const n = f.name.toLowerCase();
  if (/\.(xlsx|xlsm|xls|csv)$/.test(n)) return 'excel'; if (/\.pdf$/.test(n) || f.type === 'application/pdf') return 'pdf';
  if (/^image\//.test(f.type) || /\.(jpe?g|png|webp)$/.test(n)) return 'image'; if (/\.mp4$/.test(n) || f.type === 'video/mp4') return 'video';
  if (/\.(glb|gltf)$/.test(n)) return 'model'; return 'other';
};
const has = (s: string, re: RegExp) => re.test(s);
/** Library category from the file name (and the PDF text, when there is one). */
export function categoryOf(f: File, text = ''): { category: string; use_as?: string } {
  const n = f.name.toLowerCase().replace(/[_\-.]+/g, ' '); const t = text.slice(0, 4000).toLowerCase(); const k = kindOf(f);
  if (k === 'video') return { category: 'Walkthrough / video' }; if (k === 'model') return { category: '3D renders' };
  if (has(n, /\blogo\b/)) return { category: 'Marketing creatives', use_as: 'logo' };
  if (has(n, /rera|registration cert/) || has(t, /registration certificate of project|form\s*['"]?c['"]?\b.*rera|gujrera/)) return { category: 'RERA certificate' };
  if (has(n, /\bn ?a\b.*order|non agri|binkheti/) || has(t, /non[- ]?agricultural|n\.a\. permission|બિનખેતી/)) return { category: 'NA order' };
  if (has(n, /7 ?12|satbara|8 ?a\b|property card|title/) || has(t, /village form no\.?\s*7|7\/12|satbara/)) return { category: 'Land documents' };
  if (has(n, /noc|fire/)) return { category: 'NOC' }; if (has(n, /permission|approval|sanction|bu cert|occupancy/)) return { category: 'Approvals' };
  if (has(n, /jv|joint venture|development agreement/)) return { category: 'JV agreements' };
  if (has(n, /price|cost sheet|rate list|costing/) || has(t, /price list|cost sheet|total cost|basic rate/)) return { category: 'Cost sheets' };
  if (has(n, /floor plan|typical|unit plan|\d ?bhk|ground floor|first floor|terrace plan/)) return { category: 'Floor plans' };
  if (has(n, /layout|master plan|site plan|master layout|plotting/)) return { category: 'Site / layout plan', use_as: 'plan' };
  if (has(n, /parking/)) return { category: 'Parking plans' }; if (has(n, /structur/)) return { category: 'Structural drawings' }; if (has(n, /architect|elevation drawing|section/)) return { category: 'Architectural drawings' };
  if (has(n, /drone|aerial/)) return { category: 'Drone photos' }; if (has(n, /construction|progress|slab|work/)) return { category: 'Construction photos' };
  if (has(n, /sample|show ?flat|model flat/)) return { category: 'Sample flat' };
  if (has(n, /render|elevation|3d|view|night|day|facade|bird/)) return { category: '3D renders' };
  if (has(n, /pool|club|garden|gym|amenit|lawn|temple|play/)) return { category: 'Amenities' };
  if (has(n, /brochure|e ?brochure|catalog/) || (k === 'pdf' && has(t, /bhk|amenit|specification|club ?house|possession/))) return { category: 'Brochure', use_as: 'brochure' };
  if (has(n, /creative|post|ad\b|banner|hoarding|flyer/)) return { category: 'Marketing creatives' };
  if (k === 'image') return { category: 'Site photos' };
  return { category: 'Other' };
}

let pdfjs: any = null;
async function lib() { if (!pdfjs) { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js'; } return pdfjs; }
/** Text of a PDF – line by line. Picture-only pages (scanned brochures) are read with OCR (first 6 pages). */
export async function pdfText(f: File, progress?: (s: string) => void): Promise<string> {
  const P = await lib(); const doc = await P.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise; const out: string[] = []; const scanned: number[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {
    const pg = await doc.getPage(i); const tc = await pg.getTextContent(); const lines = new Map<number, { x: number; s: string }[]>();
    for (const it of tc.items as any[]) { if (!it.str?.trim()) continue; const y = Math.round(it.transform[5] / 3) * 3; (lines.get(y) ?? lines.set(y, []).get(y)!).push({ x: it.transform[4], s: it.str }); }
    const txt = [...lines.entries()].sort((a, b) => b[0] - a[0]).map(([, xs]) => xs.sort((a, b) => a.x - b.x).map(x => x.s).join(' ').replace(/\s+/g, ' ').trim()).join('\n');
    if (txt.replace(/\s/g, '').length < 25) scanned.push(i); out.push(txt);
  }
  if (scanned.length) {
    try { const T: any = await import('tesseract.js'); const w = await T.createWorker('eng');
      for (const i of scanned.slice(0, 6)) { progress?.(`Reading picture page ${i} of ${f.name}…`); const pg = await doc.getPage(i); const vp = pg.getViewport({ scale: 2 });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; await pg.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
        const r = await w.recognize(c); out[i - 1] = r.data.text; }
      await w.terminate(); } catch { /* the reader needs internet the first time – the file is still saved */ }
  }
  return out.join('\n');
}
export async function imageText(f: File, progress?: (s: string) => void) {
  try { const T: any = await import('tesseract.js'); const w = await T.createWorker('eng', 1, { logger: (m: any) => m.status === 'recognizing text' && progress?.(`Reading ${f.name}… ${Math.round(m.progress * 100)}%`) });
    const r = await w.recognize(f); await w.terminate(); return r.data.text as string; } catch { return ''; }
}

export const AMENITIES = ['Club house', 'Swimming pool', 'Kids pool', 'Banquet hall', 'Party lawn', 'Garden', 'Landscaped garden', 'Gym', 'Yoga deck', 'Temple', 'Children play area', 'Senior citizen corner', 'Jogging track', 'Walking track',
  'Indoor games', 'Outdoor games', 'Badminton court', 'Basketball court', 'Cricket pitch', 'Library', 'Multipurpose hall', 'Community hall', 'Amphitheatre', 'Gazebo', 'Sit-out', '24×7 security', 'CCTV', 'Video door phone', 'Intercom',
  'Covered parking', 'Visitor parking', 'Power backup', 'Lift', 'Fire safety', 'Rain-water harvesting', 'Solar lights', 'Solar water heater', 'Sewage treatment plant', 'Water softener', 'Gated community', 'Entrance gate', 'Compound wall',
  'Internal roads', 'Street lights', 'Underground drainage', 'Underground cabling', 'Wi-Fi', 'Shopping centre', 'Convenience store', 'EV charging', 'Pet park', 'Meditation area', 'Spa', 'Jacuzzi', 'Steam & sauna', 'Terrace garden'];
const AM_RE: [string, RegExp][] = AMENITIES.map(a => [a, new RegExp('\\b' + a.toLowerCase().replace(/24×7 /, '(24\\s*[x×*/]\\s*7\\s*)?').replace(/[-&]/g, '.?').replace(/ /g, '\\s*') + '\\b', 'i')]);
const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec';
const num = (s: string) => Number(s.replace(/,/g, ''));
const SQM = (v: number, u: string) => /m/i.test(u) && !/ft|feet/i.test(u) ? Math.round(v * 10.7639) : /yard|yd|var|vaar/i.test(u) ? Math.round(v * 9) : Math.round(v);
const U = '(sq\\.?\\s*ft\\.?|sqft|sft|sq\\.?\\s*feet|ft2|ft²|sq\\.?\\s*m(?:tr|eter|t)?s?\\.?|sqm|m2|m²|sq\\.?\\s*y(?:ar)?ds?|sq\\.?\\s*yd|vaar|var\\b)';
const N = '(\\d{1,3}(?:,\\d{3})+|\\d{2,6})(?:\\.\\d+)?\\s*';
const AREA_RE = new RegExp(N + U, 'i');

export type Fact = { key: string; label: string; value: any; kind?: 'lines' | 'text' };
/** Project facts in brochure / certificate text. key = "<profile section>.<field>", or "rera_no" / "amenities". */
export function findFacts(text: string, ptype?: string | null) {
  const facts: Fact[] = []; const t = text.replace(/\r/g, ''); const lines = t.split('\n').map(l => l.replace(/[•●▪■◆►✓✔*·]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const add = (key: string, label: string, value: any, kind?: Fact['kind']) => { if (value == null || value === '' || (Array.isArray(value) && !value.length) || facts.some(f => f.key === key)) return; facts.push({ key, label, value, kind }); };
  const rera = t.match(/\b(PR\/GJ\/[A-Z0-9/\-]+|P\d{11}|PRM\/[A-Z]{2,4}\/RERA\/[A-Z0-9/\-]+|RAA\d{4,}[A-Z0-9/\-]*)/i) ?? t.match(/RERA\s*(?:Reg(?:istration|n)?\.?)?\s*(?:No\.?|Number)\s*[:\-–]?\s*([A-Z0-9/\-]{8,})/i);
  if (rera) add('rera_no', 'RERA number', rera[1].replace(/[.,;]$/, ''));
  const sv = t.match(/(?:R\.?\s?S\.?|Revenue\s+Survey|Survey|Block|S\.)\s*No\.?\s*[:\-–]?\s*(\d+(?:\s*[/\-]\s*[0-9A-Z]+)*(?:\s*(?:,|&|and)\s*\d+(?:\s*[/\-]\s*[0-9A-Z]+)*)*)/i); if (sv) add('location.survey_no', 'Survey no.', sv[1].replace(/\s+/g, ' ').replace(/[,&\s]+$/, ''));
  const tp = t.match(/T\.?\s?P\.?\s*(?:S\.?|Scheme)?\s*No\.?\s*[:\-–]?\s*(\d{1,4}[A-Z]?)/i); if (tp) add('location.tp_no', 'TP no.', tp[1]);
  const fp = t.match(/F\.?\s?P\.?\s*No\.?\s*[:\-–]?\s*(\d{1,5}[A-Z/]*)/i); if (fp) add('location.fp_no', 'FP no.', fp[1]);
  const pin = t.match(/\b(3[6-9]\d{4}|39\d{4}|40\d{4})\b/); if (pin) add('location.pin', 'PIN code', pin[1]);
  for (const c of ['Vapi', 'Valsad', 'Daman', 'Silvassa', 'Sanjan', 'Umbergaon', 'Bhilad', 'Pardi', 'Navsari', 'Surat', 'Sarigam', 'Dharampur', 'Chikhli', 'Bilimora', 'Mumbai', 'Thane', 'Dahanu', 'Palghar']) if (new RegExp(`\\b${c}\\b`, 'i').test(t)) { add('location.city', 'City', c); break; }
  const addr = lines.find(l => /^(site )?address\s*[:\-–]/i.test(l) || /^site\s*[:\-–]/i.test(l)); if (addr) add('location.address', 'Full address', addr.replace(/^(site )?address\s*[:\-–]\s*|^site\s*[:\-–]\s*/i, ''));
  const area = (re: RegExp) => { for (const l of lines) if (re.test(l)) { const a = l.match(AREA_RE); if (a) return `${SQM(num(a[1]), a[2]).toLocaleString('en-IN')} sq ft`; } return null; };
  add('location.land_area', 'Land area', area(/land area|total (plot|land) area|site area|plot area of (the )?(project|land)/i));
  add('location.construction_area', 'Construction area', area(/total (construction|built.?up) area/i));
  const acres = t.match(/(\d+(?:\.\d+)?)\s*(acres?|bigha|hectares?)/i); if (acres && !facts.some(f => f.key === 'location.land_area')) add('location.land_area', 'Land area', `${acres[1]} ${acres[2]}`);
  const bhk = [...new Set([...t.matchAll(/(\d(?:\.5)?)\s*B\.?\s?H\.?\s?K/gi)].map(m => `${m[1]} BHK`))].sort(); if (bhk.length) add('details.category', 'Unit types (BHK)', bhk.join(', '));
  const fl = t.match(/\b(G\s*\+\s*\d{1,2}|B\s*\+\s*G\s*\+\s*\d{1,2}|S\s*\+\s*\d{1,2})\b/i); if (fl) { add('details.subtype', 'Sub-type', fl[1].replace(/\s+/g, '').toUpperCase()); add('structure.floors', 'Floors', fl[1].replace(/\s+/g, '').toUpperCase()); }
  const tw = t.match(/(\d{1,2})\s*(towers?|wings?|buildings?)/i); if (tw) add(`structure.${/tower/i.test(tw[2]) ? 'towers' : /wing/i.test(tw[2]) ? 'wings' : 'buildings'}`, tw[2][0].toUpperCase() + tw[2].slice(1).toLowerCase(), tw[1]);
  const un = t.match(/(\d{2,4})\s*(?:nos\.?\s*)?(units|flats|apartments|row ?houses|villas|bungalows|plots|shops)\b/i); if (un) add(/shop/i.test(un[2]) ? 'structure.shops' : 'structure.units', `Total ${un[2].toLowerCase()}`, un[1]);
  const pos = t.match(new RegExp(`possession[^\\n]{0,40}?((?:${MONTHS})[a-z]*[\\s,'’\\-]*\\d{2,4}|\\b20\\d{2}\\b)`, 'i')); if (pos) add('dates.possession_expected', 'Expected possession', pos[1]);
  const am = AM_RE.filter(([, re]) => re.test(t)).map(([a]) => a); if (am.length) add('amenities', 'Amenities', am, 'lines');
  const spec = lines.filter(l => /^(flooring|floor finish|kitchen|platform|doors?|main door|windows?|electrical|electrification|plumbing|sanitary|structure|toilets?|bath ?rooms?|walls?|paint(ing)?|plaster|tiles|dado|fittings|lift|water ?proofing|roof)\b\s*[:\-–]?\s*\S/i.test(l) && l.length < 220);
  add('about.specifications', 'Specifications', spec.slice(0, 25), 'lines');
  const adv = lines.filter(l => /\b\d+(\.\d+)?\s*(km|kms|min|mins|minutes)\b/i.test(l) && /[a-z]{2,}/i.test(l) && l.length < 120);
  add('about.location_advantages', 'Location advantages', [...new Set(adv)].slice(0, 20), 'lines');
  // unit types: lines with BHK (or row house / shop) and an area
  const types: any[] = []; const seen = new Set<string>();
  for (const l of lines) {
    const b = l.match(/(\d(?:\.5)?)\s*B\.?\s?H\.?\s?K/i); const shop = /\b(shop|office|showroom)\b/i.exec(l); if (!b && !shop) continue;
    const areas = [...l.matchAll(new RegExp(AREA_RE.source, 'gi'))].map(m => SQM(num(m[1]), m[2])); if (!areas.length) continue;
    const config = b ? `${b[1]} BHK` : shop![1][0].toUpperCase() + shop![1].slice(1).toLowerCase();
    const tn = l.match(/\btype\s*[-:]?\s*([A-Z0-9]{1,3})\b/i);
    const ty: any = { name: tn ? `Type ${tn[1].toUpperCase()}` : config, config: b ? config : '', category: shop ? config : '' };
    const lab = (re: RegExp) => { const m = l.match(new RegExp('(?:' + re.source + ')[^\\d]{0,25}' + N + U, 'i')); return m ? SQM(num(m[1]), m[2]) : null; };
    ty.carpet = lab(/carpet/); ty.saleable = lab(/saleable|super|sbua|built.?up/); ty.land_area = lab(/plot|land/); ty.construction_area = lab(/construction|constructed/);
    if (!ty.carpet && !ty.saleable && !ty.land_area && !ty.construction_area) { if (ptype === 'row_house') { ty.land_area = areas[0]; if (areas[1]) ty.construction_area = areas[1]; } else { ty.carpet = areas[0]; if (areas[1]) ty.saleable = areas[1]; } }
    const key = JSON.stringify(ty); if (seen.has(key)) continue; seen.add(key); types.push(ty);
  }
  const cat = ptype === 'row_house' ? 'Row house' : ptype === 'plot' || ptype === 'industrial' ? 'Plot' : ptype === 'commercial' ? 'Shop' : 'Flat';
  const units = parsePlanText(t, cat);
  return { facts, types: types.slice(0, 20), units: units.length >= 3 ? units : [] };
}
