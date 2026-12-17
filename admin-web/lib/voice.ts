// Shree's voice on the website: the browser's own free voices, the most natural one picked automatically
// (Edge "… Online (Natural)", then Google voices), text turned into how a person would say it, and spoken sentence by
// sentence with small pauses. The person can choose another voice and speed in Shree's ⚙ menu (kept in this browser).
export type VLang = 'hi' | 'en' | 'gu';
const FEMALE = /swara|neerja|kalpana|heera|zira|aditi|lekha|dhwani|ananya|aarohi|female|woman|google हिन्दी|google hindi/i;
const MALE = /madhur|hemant|ravi|prabhat|male\b|man\b/i;
const pref = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const setPref = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} };
const tag = (l: VLang) => l === 'en' ? 'en-IN' : l === 'gu' ? 'gu-IN' : 'hi-IN';

export function voicesFor(l: VLang): SpeechSynthesisVoice[] {
  if (typeof speechSynthesis === 'undefined') return [];
  const want = tag(l).toLowerCase(); const all = speechSynthesis.getVoices();
  let v = all.filter(x => x.lang.toLowerCase().replace('_', '-') === want);
  if (!v.length) v = all.filter(x => x.lang.toLowerCase().startsWith(want.slice(0, 2)));
  if (!v.length && l === 'gu') v = all.filter(x => x.lang.toLowerCase().startsWith('hi'));
  const score = (x: SpeechSynthesisVoice) => (/natural/i.test(x.name) ? 8 : 0) + (/online/i.test(x.name) ? 4 : 0) + (/google/i.test(x.name) ? 3 : 0) + (FEMALE.test(x.name) && !MALE.test(x.name) ? 2 : 0) + (x.lang.toLowerCase().endsWith('-in') ? 1 : 0);
  return [...v].sort((a, b) => score(b) - score(a));
}
export function chosenVoice(l: VLang) { const name = pref(`sdi.shreeVoice.${l}`); const v = voicesFor(l); return v.find(x => x.name === name) ?? v[0] ?? null; }
export function chooseVoice(l: VLang, name: string) { setPref(`sdi.shreeVoice.${l}`, name); }
export function speed() { const s = Number(pref('sdi.shreeRate')); return s >= 0.7 && s <= 1.4 ? s : 1; }
export function setSpeed(s: number) { setPref('sdi.shreeRate', String(s)); }

// ---------------------------------------------------------------- text → how a person says it
function inWords(n: number, l: VLang) {
  const W = l === 'en' ? { cr: 'crore', l: 'lakh', k: 'thousand' } : l === 'gu' ? { cr: 'કરોડ', l: 'લાખ', k: 'હજાર' } : { cr: 'करोड़', l: 'लाख', k: 'हज़ार' };
  n = Math.round(n); const parts: string[] = [];
  const cr = Math.floor(n / 1e7); n %= 1e7; const lk = Math.floor(n / 1e5); n %= 1e5; const th = Math.floor(n / 1e3); n %= 1e3;
  if (cr) parts.push(`${cr} ${W.cr}`); if (lk) parts.push(`${lk} ${W.l}`); if (th) parts.push(`${th} ${W.k}`); if (n || !parts.length) parts.push(String(n));
  return parts.join(' ');
}
export function speakable(t: string, l: VLang) {
  const rs = l === 'en' ? 'rupees' : l === 'gu' ? 'રૂપિયા' : 'रुपये';
  const crW = l === 'en' ? 'crore' : l === 'gu' ? 'કરોડ' : 'करोड़'; const lW = l === 'en' ? 'lakh' : l === 'gu' ? 'લાખ' : 'लाख';
  return t
    .replace(/₹\s?([\d.]+)\s?Cr\b/gi, (_, x) => `${x} ${crW} ${rs}`)
    .replace(/₹\s?([\d.]+)\s?L\b/g, (_, x) => `${x} ${lW} ${rs}`)
    .replace(/₹\s?([\d,]+(?:\.\d+)?)/g, (_, x) => `${inWords(Number(String(x).replace(/,/g, '')), l)} ${rs}`)
    .replace(/(\d+)%/g, l === 'en' ? '$1 percent' : '$1 प्रतिशत')
    .replace(/\p{Extended_Pictographic}|\uFE0F|[✓✔✗•*#_|]/gu, ' ')
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.').replace(/\s+/g, ' ').replace(/\s+([,.!?।])/g, '$1').trim();
}

// ---------------------------------------------------------------- speak
export function stop() { if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); }
export function speak(text: string, l: VLang, onEnd?: () => void) {
  if (typeof speechSynthesis === 'undefined') return;
  const go = () => {
    speechSynthesis.cancel(); const v = chosenVoice(l); const rate = speed();
    // sentence by sentence: small natural pauses, and long answers don't get cut by the browser
    const parts = speakable(text, l).split(/(?<=[.!?।])\s+/).map(s => s.trim()).filter(Boolean);
    parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p); u.lang = v?.lang ?? tag(l); if (v) u.voice = v;
      u.rate = rate * (/natural|online/i.test(v?.name ?? '') ? 1 : 0.95); u.pitch = 1; if (i === parts.length - 1 && onEnd) u.onend = onEnd; speechSynthesis.speak(u); });
  };
  if (speechSynthesis.getVoices().length) { go(); return; }
  let done = false; const once = () => { if (done) return; done = true; speechSynthesis.removeEventListener('voiceschanged', once); go(); };
  speechSynthesis.addEventListener('voiceschanged', once); setTimeout(once, 700);
}
