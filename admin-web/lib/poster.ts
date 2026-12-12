/** #40 — birthday poster drawn on a canvas (1080 × 1350, Instagram/WhatsApp portrait). No outside service: everything is drawn here. */
export type PosterLang = 'en' | 'hi' | 'gu';
export type PosterPerson = { name: string; first_name?: string; designation?: string | null; photo?: string | null };
export type PosterBrand = { company: string; tagline?: string | null; logo?: string | null };

export const POSTER_STYLES: { key: string; label: string; bg: [string, string]; ink: string; accent: string; balloon: string[] }[] = [
  { key: 'navy', label: 'Navy & gold', bg: ['#14264B', '#0B1630'], ink: '#FFFFFF', accent: '#F2B544', balloon: ['#E06A37', '#F2B544', '#FFFFFF', '#5AA9E6'] },
  { key: 'sunset', label: 'Sunset', bg: ['#E06A37', '#8E2E12'], ink: '#FFFFFF', accent: '#FFE3A3', balloon: ['#FFD166', '#FFFFFF', '#14264B', '#FF9F80'] },
  { key: 'confetti', label: 'Confetti', bg: ['#FFF8EF', '#FDE7D3'], ink: '#14264B', accent: '#E06A37', balloon: ['#E06A37', '#14264B', '#F2B544', '#3FA796'] },
  { key: 'royal', label: 'Royal', bg: ['#4B2A7B', '#22103F'], ink: '#FFFFFF', accent: '#F7C948', balloon: ['#F7C948', '#FF7EB6', '#FFFFFF', '#8AD7FF'] },
  { key: 'fresh', label: 'Fresh', bg: ['#0E7C7B', '#06403F'], ink: '#FFFFFF', accent: '#FFD166', balloon: ['#FFD166', '#FFFFFF', '#E06A37', '#9BE3C8'] },
];

const TITLE: Record<PosterLang, string> = { en: 'Happy Birthday', hi: 'जन्मदिन की शुभकामनाएँ', gu: 'જન્મદિવસની શુભેચ્છા' };
export const POSTER_MESSAGES: Record<PosterLang, string[]> = {
  en: [
    'Warm wishes from the whole Shree Deshik Infra family. May this year bring you good health, happiness and success.',
    'Thank you for building our foundation strong. Wishing you a year full of joy and new achievements.',
    'May every brick of this new year be laid with happiness, health and success.',
    'Your hard work inspires all of us. Have a wonderful birthday and a great year ahead!',
    'Celebrating you today! Wishing you smiles, good health and many happy returns of the day.',
  ],
  hi: [
    'Shree Deshik Infra परिवार की ओर से जन्मदिन की हार्दिक शुभकामनाएँ। आपका यह साल सेहत, ख़ुशी और सफलता से भरा हो।',
    'हमारी नींव मज़बूत करने के लिए धन्यवाद। आपका नया साल ख़ुशियों और नई उपलब्धियों से भरा हो।',
    'नए साल की हर ईंट ख़ुशी, सेहत और सफलता से रखी जाए।',
    'आपकी मेहनत हम सबको प्रेरणा देती है। जन्मदिन बहुत-बहुत मुबारक हो!',
    'आज का दिन आपके नाम! ढेर सारी मुस्कान, अच्छी सेहत और लंबी उम्र की शुभकामनाएँ।',
  ],
  gu: [
    'Shree Deshik Infra પરિવાર તરફથી જન્મદિવસની હાર્દિક શુભેચ્છા. આ વર્ષ તમને આરોગ્ય, ખુશી અને સફળતા આપે.',
    'અમારો પાયો મજબૂત કરવા બદલ આભાર. નવું વર્ષ ખુશી અને નવી સિદ્ધિઓથી ભરેલું રહે.',
    'નવા વર્ષની દરેક ઈંટ ખુશી, આરોગ્ય અને સફળતાથી મુકાય.',
    'તમારી મહેનત અમને સૌને પ્રેરણા આપે છે. જન્મદિવસ ખૂબ ખૂબ મુબારક!',
    'આજનો દિવસ તમારા નામે! ઘણું હાસ્ય, સારું આરોગ્ય અને લાંબા આયુષ્યની શુભેચ્છા.',
  ],
};

function load(src?: string | null): Promise<HTMLImageElement | null> {
  return new Promise(res => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
}
function rnd(seed: number) { let s = seed || 1; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines = 4) {
  const words = text.split(/\s+/); let line = ''; const lines: string[] = [];
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line); lines.slice(0, maxLines).forEach((l, i) => ctx.fillText(l, x, y + i * lh)); return lines.length;
}
function fit(ctx: CanvasRenderingContext2D, text: string, weight: string, start: number, maxW: number, fam: string) {
  let s = start; do { ctx.font = `${weight} ${s}px ${fam}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 20);
}
function balloon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y + r * 1.25);
  ctx.bezierCurveTo(x - 18, y + r * 1.25 + 60, x + 18, y + r * 1.25 + 110, x - 6, y + r * 1.25 + 170); ctx.stroke();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.2); g.addColorStop(0, '#ffffffaa'); g.addColorStop(0.25, color); g.addColorStop(1, color);
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, r, r * 1.22, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x - 8, y + r * 1.22 + 10); ctx.lineTo(x + 8, y + r * 1.22 + 10); ctx.lineTo(x, y + r * 1.2); ctx.fill();
}
function cake(ctx: CanvasRenderingContext2D, x: number, y: number, accent: string) {
  ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.roundRect(x - 70, y, 140, 62, 12); ctx.fill();
  ctx.fillStyle = accent; ctx.beginPath(); ctx.roundRect(x - 70, y, 140, 20, [12, 12, 0, 0]); ctx.fill();
  ctx.fillStyle = '#F7D6C6'; ctx.beginPath(); ctx.roundRect(x - 52, y - 40, 104, 42, 10); ctx.fill();
  ctx.fillStyle = '#E06A37'; for (let i = -1; i <= 1; i++) { ctx.fillRect(x + i * 28 - 4, y - 70, 8, 30); }
  ctx.fillStyle = '#FFC233'; for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.ellipse(x + i * 28, y - 80, 7, 12, 0, 0, Math.PI * 2); ctx.fill(); }
}
function gift(ctx: CanvasRenderingContext2D, x: number, y: number, c: string, ribbon: string) {
  ctx.fillStyle = c; ctx.fillRect(x - 40, y, 80, 64); ctx.fillRect(x - 46, y - 18, 92, 20);
  ctx.fillStyle = ribbon; ctx.fillRect(x - 7, y - 18, 14, 82);
  ctx.beginPath(); ctx.ellipse(x - 16, y - 26, 16, 9, -0.5, 0, Math.PI * 2); ctx.ellipse(x + 16, y - 26, 16, 9, 0.5, 0, Math.PI * 2); ctx.fill();
}

/** Draws the poster and returns the canvas. `variant` picks the colour style (0–4); `msg` picks the message (0–4). */
export async function drawPoster(canvas: HTMLCanvasElement, p: PosterPerson, brand: PosterBrand, lang: PosterLang, variant: number, msg: number) {
  const W = 1080, H = 1350; canvas.width = W; canvas.height = H; const ctx = canvas.getContext('2d')!;
  const st = POSTER_STYLES[variant % POSTER_STYLES.length]; const fam = '"Noto Sans", "Noto Sans Devanagari", "Noto Sans Gujarati", "Segoe UI", system-ui, sans-serif';
  const [photo, logo] = await Promise.all([load(p.photo), load(brand.logo)]);
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, st.bg[0]); g.addColorStop(1, st.bg[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // confetti and ribbons
  const r = rnd(p.name.length * 97 + variant * 13 + 7);
  for (let i = 0; i < 90; i++) { ctx.save(); ctx.translate(r() * W, r() * H); ctx.rotate(r() * Math.PI); ctx.globalAlpha = 0.35 + r() * 0.5; ctx.fillStyle = st.balloon[i % st.balloon.length]; ctx.fillRect(-7, -3, 14, 6); ctx.restore(); }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = st.accent; ctx.lineWidth = 6; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(0, 120); ctx.quadraticCurveTo(W / 2, 220, W, 110); ctx.stroke(); ctx.globalAlpha = 1;
  // balloons in the corners
  balloon(ctx, 120, 260, 62, st.balloon[0]); balloon(ctx, 220, 190, 48, st.balloon[1]); balloon(ctx, 960, 250, 64, st.balloon[2]); balloon(ctx, 860, 180, 46, st.balloon[3]);
  // photo
  const cx = W / 2, cy = 420, pr = 175;
  ctx.fillStyle = st.accent; ctx.beginPath(); ctx.arc(cx, cy, pr + 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(cx, cy, pr + 6, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, pr, 0, Math.PI * 2); ctx.clip();
  if (photo) { const s = Math.max((pr * 2) / photo.width, (pr * 2) / photo.height); const w = photo.width * s, h = photo.height * s; ctx.drawImage(photo, cx - w / 2, cy - h / 2, w, h); }
  else { const pg = ctx.createLinearGradient(cx - pr, cy - pr, cx + pr, cy + pr); pg.addColorStop(0, '#F7D6C6'); pg.addColorStop(1, '#E06A37'); ctx.fillStyle = pg; ctx.fillRect(cx - pr, cy - pr, pr * 2, pr * 2);
    ctx.fillStyle = '#FFFFFF'; ctx.font = `800 150px ${fam}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText((p.first_name || p.name).trim().charAt(0).toUpperCase(), cx, cy + 6); }
  ctx.restore();
  // text
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = st.accent; fit(ctx, TITLE[lang], '800', 96, W - 140, fam); ctx.fillText(TITLE[lang], cx, 720);
  ctx.fillStyle = st.ink; fit(ctx, p.name, '800', 70, W - 160, fam); ctx.fillText(p.name, cx, 810);
  if (p.designation) { ctx.globalAlpha = 0.85; fit(ctx, p.designation, '600', 38, W - 200, fam); ctx.fillText(p.designation, cx, 862); ctx.globalAlpha = 1; }
  ctx.font = `500 36px ${fam}`; ctx.fillStyle = st.ink; ctx.globalAlpha = 0.95;
  wrap(ctx, POSTER_MESSAGES[lang][msg % 5], cx, 940, W - 220, 50, 4); ctx.globalAlpha = 1;
  // cake and gifts
  cake(ctx, cx, 1150, st.accent); gift(ctx, cx - 190, 1150, st.balloon[0], st.accent); gift(ctx, cx + 190, 1150, st.balloon[3], st.accent);
  // brand strip
  ctx.fillStyle = 'rgba(255,255,255,0.94)'; ctx.fillRect(0, H - 120, W, 120);
  let tx = cx; ctx.textAlign = 'center';
  if (logo) { const lh = 76, lw = Math.min(200, logo.width * (lh / logo.height)); ctx.drawImage(logo, 60, H - 98, lw, lh); tx = (60 + lw + W) / 2; }
  ctx.fillStyle = '#14264B'; ctx.font = `800 40px ${fam}`; ctx.fillText(brand.company, tx, H - 66);
  if (brand.tagline) { ctx.fillStyle = '#E06A37'; ctx.font = `600 26px ${fam}`; ctx.fillText(brand.tagline, tx, H - 30); }
  return canvas;
}

export function posterBlob(canvas: HTMLCanvasElement): Promise<Blob> { return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('Could not make the image')), 'image/png')); }
