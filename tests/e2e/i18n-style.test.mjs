// Issue #36 — language & style checks (no server needed): English is the default; every menu item has Hindi and Gujarati;
// Hindi / Gujarati texts are in their own script (no stray English words – only acronyms and brand names); no blank translations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const KEEP = new Set(['HRMS', 'CRM', 'GPS', 'PDF', 'SDI', 'HR', 'ID', 'IDs', 'PAN', 'IFSC', 'UPI', 'RTGS', 'SMS', 'OTP', 'URL', 'TV', 'FB', 'PIN', 'km', 'Km', 'AI', 'QR', 'GST', 'TDS', 'RERA', 'KYC', 'BHK', 'WhatsApp', 'Google', 'Facebook', 'Excel', 'OK', 'PM', 'AM', 'DPR', 'EMI', 'NOC', 'TPA', 'UAN', 'PF', 'ESI', 'CSV', 'CP', '3D', 'RA', 'n', 'YouTube', 'Instagram', 'MagicBricks', 'Housing.com', 'Click-to-WhatsApp', 'xlsx', 'csv', 'Shift', 'Alt', 'Plot', 'WebM', 'Tally', 'Prime', 'Gateway', 'Import', 'Masters', 'Vouchers', 'Gemini', 'Hostinger', 'hPanel', 'Emails', 'Authenticator', 'Microsoft', 'Windows', 'Android', 'Play', 'Store', 'WebP', 'Meta', 'Manager', 'Utility', 'Ctrl', 'hr', 'accountant', 'company_head', 'super_admin']);
const stray = s => (String(s).replace(/“[^”]*”/g, '').replace(/\\?"[A-Za-z][^"]*?\\?"/g, '').match(/(?<![0-9A-Za-z])[A-Za-z][A-Za-z'’.\-/+&]*/g) ?? []).map(w => w.replace(/[.,'’]+$/, '')).filter(w => w && !KEEP.has(w) && !/^[A-Z][A-Z0-9-]{0,7}$/.test(w) && !/\d/.test(w) && !/x{2,}/i.test(w) && !['WebM', 'YYYY-MM-DD'].includes(w));
// acronyms / codes (all capitals, with digits, or placeholders like xxxx) are allowed

test('website: English default, menu fully translated, clean Hindi & Gujarati', () => {
  assert.match(read('admin-web/lib/i18n.ts'), /\|\| 'en'/, 'website default language is English');
  const dict = JSON.parse(read('admin-web/lib/i18n-dict.json')); const gu = JSON.parse(read('admin-web/lib/i18n-gu.json'));
  const shell = read('admin-web/components/Shell.tsx'); const nav = shell.slice(shell.indexOf('const NAV'), shell.indexOf('];\n', shell.indexOf('const NAV')));
  const labels = [...new Set([...nav.matchAll(/label: '([^']*)'/g), ...nav.matchAll(/\['([^']+)', \[/g)].map(m => m[1]))];
  assert.ok(labels.length > 60);
  const toEn = l => dict.hi_en[l] ?? l;
  const noHi = labels.filter(l => !dict.en_hi[l] && !dict.hi_en[l]); assert.deepEqual(noHi, [], 'menu items without Hindi');
  const noGu = labels.filter(l => !gu[toEn(l)]); assert.deepEqual(noGu, [], 'menu items without Gujarati');
  // sentence case in the menu (acronyms and names excepted)
  const title = labels.filter(l => /^[A-Za-z]/.test(l) && l.split(' ').slice(1).map(w => w.replace(/[(),]/g, '')).some(w => /^[A-Z][a-z]{2,}/.test(w) && !['WhatsApp', 'Shree'].includes(w)));
  assert.deepEqual(title, [], 'menu items must be in sentence case');
  const blankHi = Object.entries(dict.en_hi).filter(([, v]) => !String(v).trim()).map(([k]) => k); assert.deepEqual(blankHi, [], 'blank Hindi');
  const badHi = Object.entries(dict.en_hi).filter(([, v]) => stray(v).length).map(([k, v]) => `${k} → ${v}`); assert.deepEqual(badHi, [], 'English words inside Hindi');
  const badFix = Object.entries(dict.hi_fix ?? {}).filter(([, v]) => stray(v).length).map(([k, v]) => `${k} → ${v}`); assert.deepEqual(badFix, [], 'English words inside fixed Hindi');
  const needGu = [...new Set([...Object.keys(dict.en_hi), ...Object.values(dict.hi_en).filter(Boolean)])];
  assert.deepEqual(needGu.filter(e => !gu[e]), [], 'texts without Gujarati');
  const badGu = Object.entries(gu).filter(([, v]) => !String(v).trim() || stray(v).length).map(([k, v]) => `${k} → ${v}`); assert.deepEqual(badGu, [], 'English words inside Gujarati / blank Gujarati');
});

test('app: English default, every entry has Hindi and Gujarati in their own script', () => {
  const src = read('android-app/lib/core/lang.dart');
  assert.match(src, /ValueNotifier<String>\('en'\)/); assert.match(src, /\?\? 'en';/);
  const STR = String.raw`(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')`;
  const ent = new RegExp(STR + String.raw`\s*:\s*\{([^{}]*)\}`, 'g'); const kv = new RegExp(String.raw`'(hi|en|gu)'\s*:\s*` + STR, 'g');
  const problems = []; let n = 0;
  for (const name of ['_e', '_h', '_m']) {
    const i = src.indexOf(`static const Map<String, Map<String, String>> ${name} = {`); const j = src.indexOf('\n  };', i); const sec = src.slice(i, j);
    for (const m of sec.matchAll(ent)) {
      n++; const key = m[1] ?? m[2]; const v = {}; for (const x of m[3].matchAll(kv)) v[x[1]] = x[2] ?? x[3];
      const hi = name === '_h' ? (v.hi ?? key) : v.hi;
      if (!hi?.trim() || !v.gu?.trim()) problems.push(`${name} ${key}: missing hi/gu`);
      if (hi && stray(hi).length) problems.push(`${name} ${key}: hi "${hi}" has ${stray(hi).join(',')}`);
      if (v.gu && stray(v.gu).length) problems.push(`${name} ${key}: gu "${v.gu}" has ${stray(v.gu).join(',')}`);
    }
  }
  assert.ok(n > 700, 'app word lists found');
  assert.deepEqual(problems, []);
});
